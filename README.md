# Bookwyrm

An Obsidian plugin for searching books and creating notes with pre-filled frontmatter.

## Features

- Search for books directly from Obsidian
- Automatically create notes with structured frontmatter
- Streamline your book cataloging workflow

## Installation

### From Release

1. Download the latest release from the releases page
2. Extract the files into your vault's `.obsidian/plugins/bookwyrm/` folder
3. Reload Obsidian
4. Enable the plugin in Settings > Community Plugins

### Manual Installation

1. Clone this repository into your vault's `.obsidian/plugins/` folder
2. Run `pnpm install`
3. Run `pnpm run build`
4. Reload Obsidian

## Development

```bash
# Install dependencies
pnpm install

# Start development mode with hot reload
pnpm run dev

# Build for production
pnpm run build

# Deploy to vault
pnpm run deploy
```

## License

MIT
