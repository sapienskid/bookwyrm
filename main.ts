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
    moment
} from 'obsidian';

// --- INTERFACES ---
interface BookVolumeInfo { title: string; authors?: string[]; description?: string; imageLinks?: { thumbnail?: string; smallThumbnail?: string; }; categories?: string[]; publishedDate?: string; }
interface BookVolume { id: string; volumeInfo: BookVolumeInfo; }
interface GoogleBooksResponse { items: BookVolume[]; totalItems: number; }

// --- SETTINGS ---
interface BookwyrmSettings { noteFolder: string; noteTitleTemplate: string; templateFilePath: string; }
const DEFAULT_SETTINGS: BookwyrmSettings = { noteFolder: 'Books', noteTitleTemplate: '{{title}}', templateFilePath: '' };

// --- MAIN PLUGIN CLASS ---
export default class BookwyrmPlugin extends Plugin {
    settings: BookwyrmSettings;
    async onload() { console.log('Loading Bookwyrm plugin'); await this.loadSettings(); this.addRibbonIcon('book-open', 'Search for Book', () => new BookSearchModal(this.app, this).open()); this.addCommand({ id: 'open-book-search', name: 'Search for book', callback: () => new BookSearchModal(this.app, this).open() }); this.addSettingTab(new BookwyrmSettingTab(this.app, this)); this.addStyle(); }
    onunload() { console.log('Unloading Bookwyrm plugin'); }
    async loadSettings() { this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData()); }
    async saveSettings() { await this.saveData(this.settings); }
    addStyle() { const css = `.book-search-modal .book-result-item{display:flex;align-items:flex-start;padding:10px;margin-bottom:10px;border:1px solid var(--background-modifier-border);border-radius:var(--radius-m);cursor:pointer;transition:background-color .2s ease}.book-search-modal .book-result-item:hover{background-color:var(--background-modifier-hover)}.book-search-modal .book-cover{width:75px;height:110px;object-fit:cover;margin-right:15px;border-radius:var(--radius-s);background-color:var(--background-secondary)}.book-search-modal .book-info{display:flex;flex-direction:column}.book-search-modal .book-title{font-size:var(--font-ui-large);font-weight:700;color:var(--text-normal)}.book-search-modal .book-authors{font-size:var(--font-ui-small);color:var(--text-muted);margin-top:5px}.book-search-modal .book-year{font-size:var(--font-ui-small);color:var(--text-muted)}.book-search-modal .search-input-container{display:flex;width:100%;margin-bottom:20px}.book-search-modal .search-input-container input{flex-grow:1;margin-right:10px}.book-search-modal .results-container{max-height:50vh;overflow-y:auto}.bookwyrm-placeholder-docs{border-top:1px solid var(--background-modifier-border);padding-top:1rem;margin-top:1rem}.bookwyrm-placeholder-docs ul{list-style-position:inside;padding-left:1rem}.bookwyrm-placeholder-docs code{background-color:var(--background-modifier-hover);padding:0.2em 0.4em;border-radius:var(--radius-s);font-size:90%}`; const styleEl = document.createElement('style'); styleEl.id = 'bookwyrm-styles'; styleEl.innerHTML = css; document.head.appendChild(styleEl); this.register(() => document.getElementById('bookwyrm-styles')?.remove()); }
}

// --- BOOK SEARCH MODAL ---
class BookSearchModal extends Modal {
    plugin: BookwyrmPlugin;
    private searchInput: TextComponent;
    private resultsContainer: HTMLElement;
    constructor(app: App, plugin: BookwyrmPlugin) { super(app); this.plugin = plugin; }
    onOpen() { const { contentEl } = this; contentEl.addClass('book-search-modal'); contentEl.createEl('h2', { text: 'Search for a Book' }); const searchContainer = contentEl.createDiv({ cls: 'search-input-container' }); this.searchInput = new TextComponent(searchContainer).setPlaceholder('Enter book title, author, or ISBN...'); this.searchInput.inputEl.addEventListener('keydown', (e: KeyboardEvent) => { if (e.key === 'Enter') this.searchBooks(); }); new Setting(searchContainer).addButton(btn => btn.setButtonText('Search').setCta().onClick(() => this.searchBooks())); this.resultsContainer = contentEl.createDiv({ cls: 'results-container' }); }
    onClose() { this.contentEl.empty(); }
    async searchBooks() { const query = this.searchInput.getValue(); if (!query) return; this.resultsContainer.empty(); this.resultsContainer.setText('Searching...'); try { const url = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(query)}&maxResults=20`; const response = await requestUrl({ url }); const data: GoogleBooksResponse = response.json; this.resultsContainer.empty(); if (!data.items || data.items.length === 0) { this.resultsContainer.setText('No books found.'); return; } data.items.forEach(book => this.displayBookResult(book)); } catch (error) { console.error('Book search failed:', error); this.resultsContainer.setText('Failed to fetch book data.'); new Notice('Error fetching book data.'); } }
// In the BookSearchModal class

displayBookResult(book: BookVolume) {
    const { volumeInfo } = book;
    const resultEl = this.resultsContainer.createDiv({ cls: 'book-result-item' });
    const coverUrl = (volumeInfo.imageLinks?.thumbnail || volumeInfo.imageLinks?.smallThumbnail)?.replace('http://', 'https://');

    // --- START OF THE FIX ---

    // 1. Create the img element.
    const imgEl = resultEl.createEl('img', { cls: 'book-cover' });

    // 2. Immediately set its source to a transparent placeholder.
    // This prevents the browser from trying to make a network request.
    imgEl.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

    // --- END OF THE FIX ---
    
    if (coverUrl) {
        (async () => {
            try {
                // This part remains the same. It will fetch the real cover
                // and replace the transparent placeholder when it's ready.
                const response = await requestUrl({ url: coverUrl });
                const blob = new Blob([response.arrayBuffer], { type: response.headers['content-type'] || 'image/jpeg' });
                const dataUrl = URL.createObjectURL(blob);
                imgEl.setAttribute('src', dataUrl);
            } catch (error) {
                console.error('Failed to load cover:', error);
                // The image will just remain a transparent placeholder on failure.
            }
        })();
    }

    const infoEl = resultEl.createDiv({ cls: 'book-info' });
    infoEl.createDiv({ cls: 'book-title', text: volumeInfo.title });
    infoEl.createDiv({ cls: 'book-authors', text: (volumeInfo.authors || []).join(', ') });
    if (volumeInfo.publishedDate) {
        infoEl.createDiv({ cls: 'book-year', text: `(${new Date(volumeInfo.publishedDate).getFullYear()})` });
    }
    this.plugin.registerDomEvent(resultEl, 'click', () => {
        this.createBookNote(book);
        this.close();
    });
}
    async createBookNote(book: BookVolume) {
        const { volumeInfo } = book;
        const settings = this.plugin.settings;

        const bookData: Record<string, any> = {
            title: volumeInfo.title || '',
            authors: volumeInfo.authors || [],
            authors_str: (volumeInfo.authors || []).join(', '),
            description: volumeInfo.description || 'No description available.',
            cover: (volumeInfo.imageLinks?.thumbnail || '').replace('http://', 'https://'),
            category: volumeInfo.categories ? volumeInfo.categories[0] : '',
            publishedDate: volumeInfo.publishedDate || '',
            year: volumeInfo.publishedDate ? new Date(volumeInfo.publishedDate).getFullYear().toString() : '',
            date_now: moment().format('YYYY-MM-DD'),
            time_now: moment().format('HH:mm'),
        };

        const replacePlaceholders = (text: string): string => text.replace(/\{\{([^\}]+)\}\}/g, (_, key) => bookData[key.trim()] ?? '');

        let finalFrontmatter: any;
        let finalContent: string;

        const templatePath = settings.templateFilePath;
        const templateFile = templatePath ? this.app.vault.getAbstractFileByPath(templatePath) : null;

        if (templateFile instanceof TFile) {
            const rawTemplate = await this.app.vault.read(templateFile);
            let templateFrontmatter: any = {};
            let templateContent = rawTemplate;
            const frontmatterMatch = rawTemplate.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
            if (frontmatterMatch) {
                const fmText = frontmatterMatch[1];
                templateContent = frontmatterMatch[2].trim();
                try {
                    templateFrontmatter = parseYaml(fmText) || {};
                } catch (e) {
                    console.error('Invalid YAML in template frontmatter:', e);
                    new Notice('Template frontmatter is invalid YAML. Using default format.');
                    finalFrontmatter = { title: bookData.title, authors: bookData.authors, tags: ['book'], aliases: [bookData.title], cover: bookData.cover, date_started: bookData.date_now, date_finished: '' };
                    finalContent = `> ${bookData.description}`;
                }
            } else {
                // No frontmatter in template, treat whole as content
                templateFrontmatter = {};
                templateContent = rawTemplate;
            }
            if (Object.keys(templateFrontmatter).length > 0) {
                const processRecursive = (obj: any): any => {
                    if (typeof obj === 'string') return replacePlaceholders(obj);
                    if (Array.isArray(obj)) return obj.map(item => processRecursive(item));
                    if (typeof obj === 'object' && obj !== null) {
                        const newObj: { [key: string]: any } = {};
                        for (const key in obj) { newObj[key] = processRecursive(obj[key]); }
                        return newObj;
                    }
                    return obj;
                };
                finalFrontmatter = processRecursive(templateFrontmatter);
                finalContent = replacePlaceholders(templateContent);
            } else {
                finalFrontmatter = {};
                finalContent = replacePlaceholders(templateContent);
            }
        } else {
            if (templatePath) { new Notice(`Template file not found: ${templatePath}. Using default format.`); }
            finalFrontmatter = { title: bookData.title, authors: bookData.authors, tags: ['book'], aliases: [bookData.title], cover: bookData.cover, date_started: bookData.date_now, date_finished: '' };
            finalContent = `> ${bookData.description}`;
        }

        // --- THE FIX IS HERE ---
        const finalFileContent = `---
${stringifyYaml(finalFrontmatter)}
---

${finalContent}`;

        const noteTitle = replacePlaceholders(settings.noteTitleTemplate);
        const sanitizedTitle = noteTitle.replace(/[\\/:?*"<>|]/g, '-').replace(/--/g, '-').trim();
        const noteFolder = settings.noteFolder || 'Books';
        if (!(await this.app.vault.adapter.exists(noteFolder))) { await this.app.vault.createFolder(noteFolder); }
        const filePath = `${noteFolder}/${sanitizedTitle}.md`;

        if (await this.app.vault.adapter.exists(filePath)) { new Notice(`Note "${sanitizedTitle}" already exists.`); return; }
        try {
            const newFile = await this.app.vault.create(filePath, finalFileContent);
            new Notice(`Created note for "${volumeInfo.title}"`);
            this.app.workspace.getLeaf(true).openFile(newFile);
        } catch (error) { console.error('Failed to create book note:', error); new Notice('Error creating book note.'); }
    }
}

// --- FILE SUGGESTER & SETTINGS TAB ---
class TemplateFileSuggest extends AbstractInputSuggest<TFile> { constructor(app: App, private inputEl: HTMLInputElement) { super(app, inputEl); } getSuggestions(query: string): TFile[] { const lowerCaseQuery = query.toLowerCase(); return this.app.vault.getMarkdownFiles().filter(file => file.path.toLowerCase().includes(lowerCaseQuery)); } renderSuggestion(file: TFile, el: HTMLElement): void { el.createEl("div", { text: file.path }); } selectSuggestion(file: TFile): void { this.inputEl.value = file.path; this.inputEl.trigger("input"); this.close(); } }
class BookwyrmSettingTab extends PluginSettingTab {
    plugin: BookwyrmPlugin;
    constructor(app: App, plugin: BookwyrmPlugin) { super(app, plugin); this.plugin = plugin; }
    display(): void {
        const { containerEl } = this;
        containerEl.empty();
        containerEl.createEl('h2', { text: 'Bookwyrm Settings' });
        new Setting(containerEl).setName('Notes Folder').setDesc('The folder where new book notes will be saved.').addText(text => text.setPlaceholder('Example: Books').setValue(this.plugin.settings.noteFolder).onChange(async (value) => { this.plugin.settings.noteFolder = value; await this.plugin.saveSettings(); }));
        new Setting(containerEl).setName('Note Title Template').setDesc('Template for the new note\'s file name. Uses the same placeholders as the template file.').addText(text => text.setPlaceholder(DEFAULT_SETTINGS.noteTitleTemplate).setValue(this.plugin.settings.noteTitleTemplate).onChange(async (value) => { this.plugin.settings.noteTitleTemplate = value; await this.plugin.saveSettings(); }));
        new Setting(containerEl).setName('Template File Path').setDesc('Path to a template .md file. Leave blank to use a default format.').addText(text => { new TemplateFileSuggest(this.app, text.inputEl); text.setPlaceholder('Example: Templates/BookTemplate.md').setValue(this.plugin.settings.templateFilePath).onChange(async (value) => { this.plugin.settings.templateFilePath = value; await this.plugin.saveSettings(); }); });
        const placeholderDocsEl = containerEl.createDiv({ cls: 'bookwyrm-placeholder-docs' });
        placeholderDocsEl.createEl('h3', { text: 'Available Placeholders' });
        placeholderDocsEl.createEl('p', { text: 'Use these placeholders in the "Note Title Template" and within your template file (both frontmatter and content).' });
        const ul = placeholderDocsEl.createEl('ul');
        const createLi = (ph: string, desc: string) => { const li = ul.createEl('li'); li.createEl('code', { text: ph }); li.appendText(` - ${desc}`); };
        createLi('{{title}}', 'The book\'s full title.');
        createLi('{{authors}}', 'A YAML list of authors. Ideal for frontmatter.');
        createLi('{{authors_str}}', 'A comma-separated string of authors.');
        createLi('{{description}}', 'The book\'s summary/description.');
        createLi('{{cover}}', 'URL for the book cover image.');
        createLi('{{category}}', 'The primary category of the book (e.g., "Fiction").');
        createLi('{{year}}', 'The four-digit year the book was published.');
        createLi('{{publishedDate}}', 'The full published date (e.g., "1954-07-29").');
        createLi('{{date_now}}', 'The current date, e.g., "2025-10-31".');
        createLi('{{time_now}}', 'The current time, e.g., "15:06".');
    }
}