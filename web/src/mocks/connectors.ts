export type ConnectorTransport = 'http' | 'stdio';
export type ConnectorStatus = 'online' | 'error' | 'idle';

export type Connector = {
  id: string;
  name: string;
  display: { zh: string; en: string };
  transport: ConnectorTransport;
  summary: { zh: string; en: string };
  status: ConnectorStatus;
  toolCount: number;
  accent: string;
  enabled: boolean;
  url?: string;
  command?: string;
  headers?: string;
  tools: { name: string; desc: { zh: string; en: string } }[];
};

export const connectors: Connector[] = [
  {
    id: 'food',
    name: 'food',
    display: { zh: '食材库', en: 'Pantry' },
    transport: 'http',
    summary: { zh: '生财有术课程工具（真连）', en: 'SCYS course tools (live)' },
    status: 'online',
    toolCount: 12,
    accent: '#0d9488',
    enabled: true,
    url: 'https://zxp.example.com/mcp',
    headers: 'Authorization: Bearer sk-••••••••\nX-Client: assistant-hub',
    tools: [
      { name: 'search_recipe', desc: { zh: '按食材搜食谱', en: 'Search recipes by ingredient' } },
      { name: 'get_recipe', desc: { zh: '读取完整做法', en: 'Read a full recipe' } },
      { name: 'add_to_grocery', desc: { zh: '写入购物清单', en: 'Add to grocery list' } },
      { name: 'list_pantry', desc: { zh: '查看冰箱现有食材', en: 'List pantry items' } },
    ],
  },
  {
    id: 'tripai',
    name: 'tripai',
    display: { zh: '行程助手', en: 'Trip' },
    transport: 'http',
    summary: { zh: '视频生成管线（真连）', en: 'Video pipeline (live)' },
    status: 'online',
    toolCount: 8,
    accent: '#2563eb',
    enabled: true,
    url: 'https://video-mcp.example.com/mcp',
    tools: [
      { name: 'search_flight', desc: { zh: '查航班', en: 'Search flights' } },
      { name: 'search_hotel', desc: { zh: '查酒店', en: 'Search hotels' } },
    ],
  },
  {
    id: 'playwright',
    name: 'playwright',
    display: { zh: '浏览器', en: 'Browser' },
    transport: 'stdio',
    summary: { zh: 'npx @playwright/mcp --headless', en: 'npx @playwright/mcp --headless' },
    status: 'error',
    toolCount: 0,
    accent: '#ea580c',
    enabled: false,
    command: 'npx @playwright/mcp --headless',
    tools: [],
  },
  {
    id: 'notion',
    name: 'notion',
    display: { zh: '笔记', en: 'Notes' },
    transport: 'http',
    summary: { zh: '食材库（需要令牌）', en: 'Pantry (needs token)' },
    status: 'idle',
    toolCount: 6,
    accent: '#7c3aed',
    enabled: false,
    url: 'https://food.example.com/api/mcp',
    tools: [
      { name: 'search_pages', desc: { zh: '搜索页面', en: 'Search pages' } },
      { name: 'create_page', desc: { zh: '新建页面', en: 'Create a page' } },
    ],
  },
];
