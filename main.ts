import {
    App,
    Modal,
    Notice,
    Plugin,
    PluginSettingTab,
    Setting,
    requestUrl,
    TFile,
    TextComponent,
    parseYaml,
    stringifyYaml,
    AbstractInputSuggest,
    normalizePath,
    moment,
    DropdownComponent
} from 'obsidian';

interface BookVolumeInfo {
    title: string;
    authors?: string[];
    description?: string;
    imageLinks?: { thumbnail?: string; smallThumbnail?: string };
    categories?: string[];
    publishedDate?: string;
    pageCount?: number;
    language?: string;
    averageRating?: number;
    ratingsCount?: number;
    publisher?: string;
    industryIdentifiers?: { type: string; identifier: string }[];
}

interface BookVolume {
    id: string;
    volumeInfo: BookVolumeInfo;
}

interface GoogleBooksResponse {
    items: BookVolume[];
    totalItems: number;
}

interface BookwyrmSettings {
    noteFolder: string;
    noteTitleTemplate: string;
    templateFilePath: string;
}

interface SecretStorage {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
    delete(key: string): Promise<void>;
    keys(): Promise<string[]>;
}

const SECRET_KEY = 'bookwyrm-api-key';

const DEFAULT_SETTINGS: BookwyrmSettings = {
    noteFolder: 'Books',
    noteTitleTemplate: '{{title}}',
    templateFilePath: ''
};

type SearchFilter = 'all' | 'title' | 'author' | 'isbn' | 'publisher';

const FILTER_LABELS: Record<SearchFilter, string> = {
    all: 'All fields',
    title: 'Title',
    author: 'Author',
    isbn: 'ISBN',
    publisher: 'Publisher'
};

export default class BookwyrmPlugin extends Plugin {
    settings: BookwyrmSettings;
    private secretStorage: SecretStorage | null = null;

    async onload() {
        await this.loadSettings();
        this.secretStorage = this.getSecretStorage();
        await this.migrateApiKey();

        this.addRibbonIcon(
            'compass',
            'Find books',
            () => new BookSearchModal(this.app, this).open()
        );
        this.addCommand({
            id: 'open-book-search',
            name: 'Find books',
            callback: () => new BookSearchModal(this.app, this).open()
        });
        this.addSettingTab(new BookwyrmSettingTab(this.app, this));
    }

    private getSecretStorage(): SecretStorage | null {
        const plugins = (this.app as { plugins?: { secretStorage?: SecretStorage } }).plugins;
        return plugins?.secretStorage ?? null;
    }

    private async migrateApiKey() {
        const oldData = await this.loadData() as Record<string, unknown>;
        const oldKey = oldData?.apiKey as string | undefined;
        if (oldKey && this.secretStorage) {
            const stored = await this.secretStorage.get(SECRET_KEY);
            if (!stored) {
                await this.secretStorage.set(SECRET_KEY, oldKey);
            }
        }
    }

    async getApiKey(): Promise<string> {
        if (this.secretStorage) {
            const stored = await this.secretStorage.get(SECRET_KEY);
            if (stored) return stored;
        }
        const data = await this.loadData() as Record<string, unknown>;
        return (data?.apiKey as string) || '';
    }

    async setApiKey(key: string): Promise<void> {
        const data = await this.loadData() as Record<string, unknown>;
        if (key) {
            data.apiKey = key;
            if (this.secretStorage) {
                await this.secretStorage.set(SECRET_KEY, key);
            }
        } else {
            delete data.apiKey;
            if (this.secretStorage) {
                await this.secretStorage.delete(SECRET_KEY);
            }
        }
        await this.saveData(data);
    }

    async loadSettings() {
        this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData() as Partial<BookwyrmSettings>);
    }

    async saveSettings() {
        await this.saveData(this.settings);
    }
}

class BookSearchModal extends Modal {
    plugin: BookwyrmPlugin;
    private searchInput: TextComponent;
    private filterDropdown: DropdownComponent;
    private resultsContainer: HTMLElement;
    private statusEl: HTMLElement;
    private searchTimeout: number | null = null;
    private currentFilter: SearchFilter = 'all';
    private lastResults: BookVolume[] | null = null;

    constructor(app: App, plugin: BookwyrmPlugin) {
        super(app);
        this.plugin = plugin;
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.addClass('book-search-modal');
        contentEl.createEl('h2', { text: 'Find a book' });

        const searchContainer = contentEl.createDiv({ cls: 'search-input-container' });
        this.searchInput = new TextComponent(searchContainer)
            .setPlaceholder('Enter title, author, or isbn...');
        this.searchInput.inputEl.addEventListener('input', () => {
            if (this.searchTimeout) window.clearTimeout(this.searchTimeout);
            this.searchTimeout = window.setTimeout(() => void this.searchBooks(), 400);
        });
        this.searchInput.inputEl.addEventListener('keydown', (e: KeyboardEvent) => {
            if (e.key === 'Enter') {
                if (this.searchTimeout) window.clearTimeout(this.searchTimeout);
                void this.searchBooks();
            }
        });

        const searchBtn = searchContainer.createEl('button', {
            text: 'Search',
            cls: 'mod-cta'
        });
        searchBtn.addEventListener('click', () => {
            if (this.searchTimeout) window.clearTimeout(this.searchTimeout);
            void this.searchBooks();
        });

        const filterRow = contentEl.createDiv({ cls: 'bookwyrm-filter-row' });
        filterRow.createSpan({ cls: 'bookwyrm-filter-label', text: 'Search in' });
        this.filterDropdown = new DropdownComponent(filterRow);
        for (const [value, label] of Object.entries(FILTER_LABELS)) {
            this.filterDropdown.addOption(value, label);
        }
        this.filterDropdown.onChange((value: string) => {
            this.currentFilter = value as SearchFilter;
            const placeholder = this.currentFilter === 'all'
                ? 'Enter title, author, or isbn...'
                : `Search by ${FILTER_LABELS[this.currentFilter].toLowerCase()}...`;
            this.searchInput.setPlaceholder(placeholder);
        });

        this.resultsContainer = contentEl.createDiv({ cls: 'results-container' });
        this.statusEl = contentEl.createDiv({ cls: 'bookwyrm-status' });
    }

    onClose() {
        if (this.searchTimeout) window.clearTimeout(this.searchTimeout);
        this.contentEl.empty();
    }

    buildSearchQuery(query: string): string {
        const q = encodeURIComponent(query);
        switch (this.currentFilter) {
            case 'author': return `inauthor:${q}`;
            case 'title': return `intitle:${q}`;
            case 'isbn': return `isbn:${q}`;
            case 'publisher': return `inpublisher:${q}`;
            default: return q;
        }
    }

    async searchBooks() {
        const query = this.searchInput.getValue().trim();
        if (!query) return;

        this.lastResults = null;
        this.resultsContainer.empty();
        this.resultsContainer.addClass('is-loading');
        this.resultsContainer.createDiv({ cls: 'bookwyrm-spinner' });
        this.statusEl.setText('');

        const apiKey = await this.plugin.getApiKey();

        try {
            const searchQuery = this.buildSearchQuery(query);
            let url = `https://www.googleapis.com/books/v1/volumes?q=${searchQuery}&maxResults=20`;
            if (apiKey) {
                url += `&key=${encodeURIComponent(apiKey)}`;
            }
            const response = await requestUrl({ url });
            const data = response.json as GoogleBooksResponse;

            this.resultsContainer.removeClass('is-loading');
            this.resultsContainer.empty();

            if (!data.items || data.items.length === 0) {
                this.resultsContainer.setText('No books found.');
                return;
            }

            this.lastResults = data.items;
            this.resultsContainer.addClass('has-results');
            this.statusEl.setText(`Found ${data.totalItems} result${data.totalItems !== 1 ? 's' : ''}`);
            this.renderResults(data.items);
        } catch (error) {
            this.resultsContainer.removeClass('is-loading');
            this.resultsContainer.empty();
            const err = error as { status?: number };
            const status = err.status;

            const errorContainer = this.resultsContainer.createDiv({ cls: 'bookwyrm-error' });
            if (status === 429) {
                errorContainer.createEl('p', {
                    text: 'Google books API rate limit exceeded. Add an API key in settings to remove this limit.'
                });
                if (!apiKey) {
                    const linkEl = errorContainer.createEl('p');
                    linkEl.createSpan().setText('Get a free API key from ');
                    const link = linkEl.createEl('a', {
                        attr: { href: 'https://console.cloud.google.com/apis/credentials', target: '_blank' }
                    });
                    link.createSpan().setText('console.cloud.google.com/apis/credentials');
                }
            } else if (status) {
                errorContainer.createEl('p', { text: `Request failed (HTTP ${status}).` });
            } else {
                errorContainer.createEl('p', { text: 'Network error. Check your connection.' });
            }

            const retryBtn = errorContainer.createEl('button', { text: 'Try again', cls: 'mod-cta' });
            retryBtn.addEventListener('click', () => void this.searchBooks());
        }
    }

    renderResults(books: BookVolume[]) {
        this.resultsContainer.empty();
        this.resultsContainer.addClass('has-results');
        for (const book of books) {
            this.renderResultCard(book);
        }
    }

    renderResultCard(book: BookVolume) {
        const { volumeInfo } = book;
        const card = this.resultsContainer.createDiv({ cls: 'book-result-item' });
        card.setAttr('tabindex', '0');
        card.setAttr('aria-label', `View details for ${volumeInfo.title}`);

        const coverUrl = (volumeInfo.imageLinks?.thumbnail || volumeInfo.imageLinks?.smallThumbnail)
            ?.replace('http://', 'https://');

        const imgEl = card.createEl('img', { cls: 'book-cover' });
        imgEl.setAttr('alt', volumeInfo.title ? `Cover of ${volumeInfo.title}` : 'Book cover');

        if (coverUrl) {
            void this.loadCover(imgEl, coverUrl);
        }

        const infoEl = card.createDiv({ cls: 'book-info' });
        infoEl.createDiv({ cls: 'book-title', text: volumeInfo.title });
        infoEl.createDiv({ cls: 'book-authors', text: (volumeInfo.authors || []).join(', ') });
        if (volumeInfo.publishedDate) {
            infoEl.createDiv({
                cls: 'book-year',
                text: `(${new Date(volumeInfo.publishedDate).getFullYear()})`
            });
        }
        if (volumeInfo.categories && volumeInfo.categories.length > 0) {
            infoEl.createDiv({ cls: 'book-category', text: volumeInfo.categories[0] });
        }
        if (volumeInfo.pageCount) {
            infoEl.createDiv({ cls: 'book-meta', text: `${volumeInfo.pageCount} pages` });
        }

        const viewBtn = card.createEl('button', {
            cls: 'mod-cta book-view-btn',
            text: 'View details'
        });
        viewBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.showBookDetail(book);
        });

        card.addEventListener('keydown', (e: KeyboardEvent) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                this.showBookDetail(book);
            }
        });
    }

    showBookDetail(book: BookVolume) {
        const { volumeInfo } = book;
        this.resultsContainer.empty();
        this.resultsContainer.removeClass('has-results');
        this.statusEl.setText('');

        const backBtn = this.resultsContainer.createEl('button', {
            cls: 'bookwyrm-back-btn',
            text: 'Back to results'
        });
        backBtn.addEventListener('click', () => {
            if (this.lastResults) {
                this.renderResults(this.lastResults);
            } else {
                void this.searchBooks();
            }
        });

        const detail = this.resultsContainer.createDiv({ cls: 'bookwyrm-detail' });

        const header = detail.createDiv({ cls: 'bookwyrm-detail-header' });
        const coverUrl = (volumeInfo.imageLinks?.thumbnail || volumeInfo.imageLinks?.smallThumbnail)
            ?.replace('http://', 'https://')
            ?.replace('zoom=1', 'zoom=2');

        if (coverUrl) {
            const imgEl = header.createEl('img', { cls: 'bookwyrm-detail-cover' });
            imgEl.setAttr('alt', volumeInfo.title ? `Cover of ${volumeInfo.title}` : 'Book cover');
            void this.loadCover(imgEl, coverUrl);
        }

        const headerInfo = header.createDiv({ cls: 'bookwyrm-detail-header-info' });
        headerInfo.createEl('h3', { cls: 'bookwyrm-detail-title', text: volumeInfo.title });
        if (volumeInfo.authors && volumeInfo.authors.length > 0) {
            headerInfo.createEl('p', { cls: 'bookwyrm-detail-authors', text: `by ${volumeInfo.authors.join(', ')}` });
        }

        const metadata = detail.createDiv({ cls: 'bookwyrm-detail-metadata' });
        const addMeta = (label: string, value: string) => {
            if (!value) return;
            const row = metadata.createDiv({ cls: 'bookwyrm-detail-meta-row' });
            row.createSpan({ cls: 'bookwyrm-detail-meta-label', text: label });
            row.createSpan({ cls: 'bookwyrm-detail-meta-value', text: value });
        };

        addMeta('Published', volumeInfo.publishedDate || '');
        if (volumeInfo.publisher) addMeta('Publisher', volumeInfo.publisher);
        if (volumeInfo.pageCount) addMeta('Pages', String(volumeInfo.pageCount));
        if (volumeInfo.categories && volumeInfo.categories.length > 0) {
            addMeta('Categories', volumeInfo.categories.join(', '));
        }
        if (volumeInfo.language) addMeta('Language', volumeInfo.language.toUpperCase());

        if (volumeInfo.averageRating !== undefined) {
            const stars = '\u2605'.repeat(Math.round(volumeInfo.averageRating)) +
                '\u2606'.repeat(5 - Math.round(volumeInfo.averageRating));
            const ratingText = volumeInfo.ratingsCount
                ? `${stars} (${volumeInfo.averageRating} · ${volumeInfo.ratingsCount} ratings)`
                : `${stars} (${volumeInfo.averageRating})`;
            addMeta('Rating', ratingText);
        }

        if (volumeInfo.industryIdentifiers) {
            for (const id of volumeInfo.industryIdentifiers) {
                addMeta(id.type, id.identifier);
            }
        }

        if (volumeInfo.description) {
            detail.createEl('h4', { cls: 'bookwyrm-detail-section-title', text: 'Description' });
            detail.createEl('p', { cls: 'bookwyrm-detail-description', text: volumeInfo.description });
        }

        const actionRow = detail.createDiv({ cls: 'bookwyrm-detail-actions' });
        const createBtn = actionRow.createEl('button', {
            cls: 'mod-cta',
            text: 'Create note'
        });
        createBtn.addEventListener('click', () => {
            void this.createBookNote(book);
            this.close();
        });
    }

    private async loadCover(imgEl: HTMLImageElement, coverUrl: string) {
        try {
            const response = await requestUrl({ url: coverUrl });
            const blob = new Blob([response.arrayBuffer], {
                type: response.headers['content-type'] || 'image/jpeg'
            });
            const dataUrl = URL.createObjectURL(blob);
            imgEl.setAttr('src', dataUrl);
        } catch (error) {
            console.error('Failed to load book cover:', error);
        }
    }

    async createBookNote(book: BookVolume) {
        const { volumeInfo } = book;
        const settings = this.plugin.settings;

        const getIsbn = (type: string): string => {
            return volumeInfo.industryIdentifiers?.find(i => i.type === type)?.identifier || '';
        };

        const bookData: Record<string, string | string[]> = {
            title: volumeInfo.title || '',
            authors: volumeInfo.authors || [],
            authors_str: (volumeInfo.authors || []).join(', '),
            description: volumeInfo.description || 'No description available.',
            cover: (volumeInfo.imageLinks?.thumbnail || '').replace('http://', 'https://'),
            category: volumeInfo.categories ? volumeInfo.categories[0] : '',
            categories: volumeInfo.categories || [],
            publishedDate: volumeInfo.publishedDate || '',
            year: volumeInfo.publishedDate
                ? new Date(volumeInfo.publishedDate).getFullYear().toString()
                : '',
            publisher: volumeInfo.publisher || '',
            pages: volumeInfo.pageCount ? String(volumeInfo.pageCount) : '',
            isbn10: getIsbn('ISBN_10') || getIsbn('ISBN-10'),
            isbn13: getIsbn('ISBN_13') || getIsbn('ISBN-13'),
            isbn: getIsbn('ISBN_13') || getIsbn('ISBN_10') || '',
            language: volumeInfo.language || '',
            rating: volumeInfo.averageRating !== undefined ? String(volumeInfo.averageRating) : '',
            date_now: moment().format('YYYY-MM-DD'),
            time_now: moment().format('HH:mm'),
        };

        const replacePlaceholders = (text: string): string =>
            text.replace(/\{\{([^}]+)\}\}/g, (_match: string, key: string) => {
                const value = bookData[key.trim()];
                return Array.isArray(value) ? value.join(', ') : (value ?? '');
            });

        const templatePath = settings.templateFilePath;
        const templateFile = templatePath
            ? this.app.vault.getAbstractFileByPath(templatePath)
            : null;

        const processRecursive = (obj: unknown): unknown => {
            if (typeof obj === 'string') return replacePlaceholders(obj);
            if (Array.isArray(obj)) return obj.map(item => processRecursive(item));
            if (typeof obj === 'object' && obj !== null) {
                const result: Record<string, unknown> = {};
                for (const key of Object.keys(obj)) {
                    result[key] = processRecursive((obj as Record<string, unknown>)[key]);
                }
                return result;
            }
            return obj;
        };

        let finalFrontmatter: Record<string, unknown>;
        let finalContent: string;

        if (templateFile instanceof TFile) {
            const rawTemplate = await this.app.vault.read(templateFile);
            const frontmatterMatch = rawTemplate.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);

            if (frontmatterMatch) {
                const fmText = frontmatterMatch[1];
                const templateContent = frontmatterMatch[2].trim();
                try {
                    const parsed = (parseYaml(fmText) || {}) as Record<string, unknown>;
                    finalFrontmatter = processRecursive(parsed) as Record<string, unknown>;
                    finalContent = replacePlaceholders(templateContent);
                } catch {
                    new Notice('Template frontmatter is invalid YAML. Using default format.');
                    finalFrontmatter = {
                        title: bookData.title,
                        authors: bookData.authors,
                        tags: ['book'],
                        aliases: [bookData.title],
                        cover: bookData.cover,
                        date_started: bookData.date_now,
                        date_finished: ''
                    };
                    finalContent = `> ${String(bookData.description)}`;
                }
            } else {
                finalFrontmatter = {};
                finalContent = replacePlaceholders(rawTemplate);
            }
        } else {
            if (templatePath) {
                new Notice(`Template file not found: ${templatePath}. Using default format.`);
            }
            finalFrontmatter = {
                title: bookData.title,
                authors: bookData.authors,
                tags: ['book'],
                aliases: [bookData.title],
                cover: bookData.cover,
                date_started: bookData.date_now,
                date_finished: ''
            };
            finalContent = `> ${String(bookData.description)}`;
        }

        const finalFileContent = `---
${stringifyYaml(finalFrontmatter)}
---

${finalContent}`;

        const noteTitle = replacePlaceholders(settings.noteTitleTemplate);
        const sanitizedTitle = noteTitle
            .replace(/[\\/:?*"<>|]/g, '-')
            .replace(/--/g, '-')
            .trim();
        const noteFolder = normalizePath(settings.noteFolder || 'Books');
        const filePath = normalizePath(`${noteFolder}/${sanitizedTitle}.md`);

        const folderExists = await this.app.vault.adapter.exists(noteFolder);
        if (!folderExists) {
            await this.app.vault.createFolder(noteFolder);
        }

        if (await this.app.vault.adapter.exists(filePath)) {
            new Notice(`Note "${sanitizedTitle}" already exists.`);
            return;
        }

        try {
            const newFile = await this.app.vault.create(filePath, finalFileContent);
            new Notice(`Created note for "${volumeInfo.title}"`);
            void this.app.workspace.getLeaf(true).openFile(newFile);
        } catch (error) {
            console.error('Failed to create book note:', error);
            new Notice('Error creating book note.');
        }
    }
}

class TemplateFileSuggest extends AbstractInputSuggest<TFile> {
    constructor(app: App, private inputEl: HTMLInputElement) {
        super(app, inputEl);
    }

    getSuggestions(query: string): TFile[] {
        const lowerCaseQuery = query.toLowerCase();
        return this.app.vault.getMarkdownFiles()
            .filter(file => file.path.toLowerCase().includes(lowerCaseQuery));
    }

    renderSuggestion(file: TFile, el: HTMLElement): void {
        el.createDiv({ text: file.path });
    }

    selectSuggestion(file: TFile): void {
        this.inputEl.value = file.path;
        this.inputEl.trigger('input');
        this.close();
    }
}

class BookwyrmSettingTab extends PluginSettingTab {
    plugin: BookwyrmPlugin;

    constructor(app: App, plugin: BookwyrmPlugin) {
        super(app, plugin);
        this.plugin = plugin;
    }

    display(): void {
        const { containerEl } = this;
        containerEl.empty();

        new Setting(containerEl).setName('Book note preferences').setHeading();

        new Setting(containerEl)
            .setName('Notes folder')
            .setDesc('The folder where new book notes will be saved.')
            .addText(text =>
                text.setPlaceholder('Example: Books')
                    .setValue(this.plugin.settings.noteFolder)
                    .onChange(async (value) => {
                        this.plugin.settings.noteFolder = value;
                        await this.plugin.saveSettings();
                    })
            );

        new Setting(containerEl)
            .setName('Note title template')
            .setDesc('Template for the new note\'s file name. Uses the same placeholders as the template file.')
            .addText(text =>
                text.setPlaceholder(DEFAULT_SETTINGS.noteTitleTemplate)
                    .setValue(this.plugin.settings.noteTitleTemplate)
                    .onChange(async (value) => {
                        this.plugin.settings.noteTitleTemplate = value;
                        await this.plugin.saveSettings();
                    })
            );

        new Setting(containerEl)
            .setName('Template file path')
            .setDesc('Path to a template .md file. Leave blank to use a default format.')
            .addText(text => {
                new TemplateFileSuggest(this.app, text.inputEl);
                text.setPlaceholder('Example: Templates/BookTemplate.md')
                    .setValue(this.plugin.settings.templateFilePath)
                    .onChange(async (value) => {
                        this.plugin.settings.templateFilePath = value;
                        await this.plugin.saveSettings();
                    });
            });

        new Setting(containerEl).setName('Google books API').setHeading();

        const apiKeySetting = new Setting(containerEl)
            .setName('API key')
            .setDesc('Add a Google books API key to avoid rate limits. Stored securely in your system keychain.')
            .addText(text => {
                text.inputEl.type = 'password';
                text.setPlaceholder('Enter your API key')
                    .onChange((value) => {
                        void this.plugin.setApiKey(value);
                    });
                void this.plugin.getApiKey().then(key => {
                    if (key) {
                        text.setValue(key);
                        apiKeySetting.setDesc('API key is saved. Enter a new value to change it.');
                    }
                });
            });

        new Setting(containerEl).setName('Available placeholders').setHeading();
        const placeholderDocsEl = containerEl.createDiv({ cls: 'bookwyrm-placeholder-docs' });
        placeholderDocsEl.createEl('p', {
            text: 'Use these placeholders in the "note title template" and within your template file (both frontmatter and content).'
        });

        const ul = placeholderDocsEl.createEl('ul');
        const addPlaceholder = (ph: string, desc: string) => {
            const li = ul.createEl('li');
            li.createEl('code', { text: ph });
            li.appendText(` - ${desc}`);
        };

        addPlaceholder('{{title}}', "The book's full title.");
        addPlaceholder('{{authors}}', 'A YAML list of authors. Ideal for frontmatter.');
        addPlaceholder('{{authors_str}}', 'A comma-separated string of authors.');
        addPlaceholder('{{description}}', "The book's summary/description.");
        addPlaceholder('{{cover}}', 'URL for the book cover image.');
        addPlaceholder('{{category}}', 'The primary category of the book (e.g., "Fiction").');
        addPlaceholder('{{categories}}', 'A YAML list of all categories.');
        addPlaceholder('{{year}}', 'The four-digit year the book was published.');
        addPlaceholder('{{publishedDate}}', 'The full published date (e.g., "1954-07-29").');
        addPlaceholder('{{publisher}}', 'The publisher name.');
        addPlaceholder('{{pages}}', 'Number of pages.');
        addPlaceholder('{{isbn}}', 'ISBN-13 or ISBN-10 if available.');
        addPlaceholder('{{isbn10}}', 'ISBN-10 identifier.');
        addPlaceholder('{{isbn13}}', 'ISBN-13 identifier.');
        addPlaceholder('{{language}}', 'Language code (e.g., "EN").');
        addPlaceholder('{{rating}}', 'Average rating (e.g., "4.5").');
        addPlaceholder('{{date_now}}', 'The current date, e.g., "2025-10-31".');
        addPlaceholder('{{time_now}}', 'The current time, e.g., "15:06".');
    }
}
