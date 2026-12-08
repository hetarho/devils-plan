type WorkspaceTokens = Record<
  `--workspace-${'canvas' | 'panel' | 'field' | 'raised' | 'border' | 'ink' | 'muted' | 'accent' | 'success' | 'error' | 'tab-border' | 'tab-padding'}`,
  string
>;

export interface Theme {
  id: string;
  label: string;
  title: string;
  imageAssets: boolean;
  quiet?: boolean;
  workspace?: {
    mark: string;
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
      mark: '›_',
      tokens: {
        '--workspace-canvas': '#101613',
        '--workspace-panel': '#18211c',
        '--workspace-field': '#101814',
        '--workspace-raised': '#24382d',
        '--workspace-border': '#41584b',
        '--workspace-ink': '#d6e5d9',
        '--workspace-muted': '#a4b8a9',
        '--workspace-accent': '#8bdeb0',
        '--workspace-success': '#8bdeb0',
        '--workspace-error': '#f3a9a4',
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

export function findTheme(id: string | null): Theme {
  return themes.find((theme) => theme.id === id) ?? defaultTheme;
}
