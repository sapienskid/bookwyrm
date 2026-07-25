# Bookwyrm

Search books via Google Books API and create notes with structured frontmatter — all from within Obsidian.

## Features

- **Search books** by title, author, ISBN, or publisher
- **Filter search** with dedicated fields (title, author, ISBN, publisher)
- **Book detail preview** — view full metadata before creating a note
- **Custom templates** with placeholders for frontmatter and content
- **Mobile compatible** — works on iOS and Android
- **API key support** — add a Google Books API key to avoid rate limits (stored securely)

### Detail view metadata

| Field | Description |
|-------|-------------|
| Published date, publisher | Publication info |
| Pages | Page count |
| Categories | Genre/tags |
| Rating | Star rating with vote count |
| ISBN-10 / ISBN-13 | Standard book identifiers |
| Description | Full book summary |

### Template placeholders

Use any of these in your note title template or `.md` template file:

`{{title}}` `{{authors}}` `{{authors_str}}` `{{description}}` `{{cover}}` `{{category}}` `{{categories}}` `{{publishedDate}}` `{{year}}` `{{publisher}}` `{{pages}}` `{{isbn}}` `{{isbn10}}` `{{isbn13}}` `{{language}}` `{{rating}}` `{{date_now}}` `{{time_now}}`

## Installation

### From release (once published)

1. Download the latest release
2. Extract `main.js`, `manifest.json`, and `styles.css` into `.obsidian/plugins/bookwyrm/`
3. Reload Obsidian and enable the plugin

### Manual (development)

```bash
git clone git@github.com:sapienskid/bookwyrm.git
cd bookwyrm
pnpm install
pnpm run build
```

Then copy `main.js`, `manifest.json`, and `styles.css` to your vault's `.obsidian/plugins/bookwyrm/` folder.

## Usage

1. Click the compass icon in the ribbon bar, or run **Find books** from the command palette
2. Optionally select a search filter (title, author, ISBN, publisher)
3. Enter your query and press Enter
4. Click **View details** on a result to see full metadata
5. Click **Create note** to generate a Markdown note with frontmatter

### Getting an API key

The Google Books API has strict rate limits without a key. To remove them:

1. Go to [console.cloud.google.com/apis/credentials](https://console.cloud.google.com/apis/credentials)
2. Create a new API key (enable the Books API)
3. Paste it in Settings → Bookwyrm → API key (stored securely in your system keychain)

## Development

```bash
pnpm run dev       # watch mode with auto-rebuild
pnpm run build     # production build
pnpm run lint      # run ESLint
pnpm run deploy    # build + deploy to vault
```

Set `OBSIDIAN_VAULT_PATH` to your vault directory for the deploy script.

## License

MIT
