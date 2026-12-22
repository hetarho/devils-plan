type WorkspaceTokens = Record<
  `--workspace-${'canvas' | 'panel' | 'field' | 'raised' | 'border' | 'ink' | 'muted' | 'accent' | 'success' | 'error' | 'tab-border' | 'tab-padding'}`,
  string
> & { '--workspace-primary'?: string };

export interface Theme {
  id: string;
  label: string;
  title: string;
  imageAssets: boolean;
  quiet?: boolean;
  workspace?: {
    mark: string;
    monochrome?: boolean;
    tokens: WorkspaceTokens;
  };
}

// New workspace themes only need another entry. The selector and shared stylesheet consume this catalog.
export const defaultTheme: Theme = {
  id: 'default',
  label: '기본',
  title: '두뇌게임',
  imageAssets: true,
};

export const themes: readonly Theme[] = [
  defaultTheme,
  {
    id: 'terminal',
    label: '터미널',
    title: 'terminal',
    imageAssets: false,
    quiet: true,
    workspace: {
      mark: '>_',
      monochrome: true,
      tokens: {
        '--workspace-canvas': '#000000',
        '--workspace-panel': '#000000',
        '--workspace-field': '#000000',
        '--workspace-raised': '#000000',
        '--workspace-border': '#393939',
        '--workspace-ink': '#f2f2f2',
        '--workspace-muted': '#d4d4d4',
        '--workspace-accent': '#f2f2f2',
        '--workspace-success': '#f2f2f2',
        '--workspace-error': '#f2f2f2',
        '--workspace-primary': '#c4f29a',
        '--workspace-tab-border': '0px',
        '--workspace-tab-padding': '0px',
      },
    },
  },
  {
    id: 'editor',
    label: '코드 편집기',
    title: 'workspace.ts',
    imageAssets: false,
    quiet: true,
    workspace: {
      mark: '◇',
      tokens: {
        '--workspace-canvas': '#181b22',
        '--workspace-panel': '#222631',
        '--workspace-field': '#1b1f28',
        '--workspace-raised': '#2d394e',
        '--workspace-border': '#4a556b',
        '--workspace-ink': '#dce4f1',
        '--workspace-muted': '#a9b5ca',
        '--workspace-accent': '#9fbefa',
        '--workspace-success': '#9ad6b4',
        '--workspace-error': '#f1a7b3',
        '--workspace-tab-border': '1px',
        '--workspace-tab-padding': '14px',
      },
    },
  },
];

/** The colour of the page under the browser's bar. index.html carries the default theme's. */
export function barColor(theme: Theme): string {
  return theme.workspace?.tokens['--workspace-canvas'] ?? '#12100e';
}

export function findTheme(id: string | null): Theme {
  return themes.find((theme) => theme.id === id) ?? defaultTheme;
}
