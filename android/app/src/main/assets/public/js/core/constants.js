/**
 * 常量与元数据（纯数据，无 DOM 依赖，可被测试与浏览器共同引用）。
 * 存储键带版本号； schema 版本集中在 SCHEMA_VERSION，迁移逻辑见 state/persistence.js。
 */

export const SCHEMA_VERSION = 4;

export const STORAGE = {
  TASKS: 'zhixu_tasks_v4',
  API: 'zhixu_api_v4',
  UI: 'zhixu_ui_v4',
  POMO: 'zhixu_pomo_v4',
  WELC: 'zhixu_welcome_v4',
  META: 'zhixu_meta_v4',
  REMINDERS: 'zhixu_reminders_v4',
  LAST_BACKUP: 'zhixu_lastBackup',
  // 旧版 v3 键，仅用于一次性迁移读取，不再写入。
  LEGACY: {
    TASKS: 'zhixu_tasks_v3',
    API: 'zhixu_api_v3',
    UI: 'zhixu_ui_v3',
    POMO: 'zhixu_pomo_v3',
    WELC: 'zhixu_welcome_v3'
  }
};

export const PRIORITY = { high: '高', med: '中', low: '低' };
export const PRIORITY_ORDER = { high: 0, med: 1, low: 2 };
export const STATUS = { todo: '未完成', doing: '进行中', done: '已完成' };
export const CATEGORIES = ['工作', '学习', '生活'];

export const SCENE_PROFILES = [
  { key: 'student',   name: '中小学生',     icon: '🎒', color: '#4F8BFF', desc: '课业作业、考试复习、兴趣培养' },
  { key: 'college',   name: '大学生/研究生', icon: '🎓', color: '#7C5CFF', desc: '课程论文、社团活动、实习求职' },
  { key: 'art',       name: '艺考艺术生',   icon: '🎨', color: '#FF6B9A', desc: '专业训练、作品集、文化课' },
  { key: 'dev',       name: '程序员',       icon: '💻', color: '#00D2FF', desc: '项目开发、技术学习、CodeReview' },
  { key: 'pm',        name: '产品运营',     icon: '📊', color: '#FFC857', desc: '需求分析、数据分析、用户调研' },
  { key: 'designer',  name: '设计师',        icon: '✏️', color: '#A855F7', desc: '设计稿、灵感收集、客户沟通' },
  { key: 'teacher',   name: '教师',          icon: '📚', color: '#22C55E', desc: '备课、批改作业、教研活动' },
  { key: 'medical',   name: '医护',          icon: '🏥', color: '#EF4444', desc: '值班排班、病例记录、考试复习' },
  { key: 'creator',   name: '自媒体',        icon: '📱', color: '#F97316', desc: '内容创作、拍摄剪辑、平台运营' },
  { key: 'ecommerce', name: '电商个体户',   icon: '🛒', color: '#EC4899', desc: '进货上架、客服回复、活动策划' },
  { key: 'mom',       name: '宝妈',          icon: '👶', color: '#FB7185', desc: '育儿日程、家庭采购、亲子活动' },
  { key: 'retiree',   name: '退休',          icon: '🌿', color: '#10B981', desc: '健康管理、兴趣学习、社交活动' },
  { key: 'exam',      name: '考公考证',      icon: '📋', color: '#3B82F6', desc: '刷题练习、模拟考试、资料整理' },
  { key: 'startup',   name: '创业者',       icon: '🚀', color: '#6366F1', desc: '商业计划、融资对接、团队管理' }
];

/**
 * 第三方兼容 OpenAI 协议接口预设。
 * 注意：预设只填公开的接口地址与模型名；任何 Key 都由用户在本地自行填写，
 * 仓库代码、导出备份与日志中都不包含、也不会写入任何密钥。
 */
export const AI_PRESETS = [
  { n: '豆包/火山方舟', url: 'https://ark.cn-beijing.volces.com/api/v3/chat/completions', model: 'doubao-seed-1-6-250615' },
  { n: 'DeepSeek',     url: 'https://api.deepseek.com/v1/chat/completions', model: 'deepseek-chat' },
  { n: 'OpenAI',       url: 'https://api.openai.com/v1/chat/completions', model: 'gpt-4o-mini' },
  { n: '智谱 GLM',      url: 'https://open.bigmodel.cn/api/paas/v4/chat/completions', model: 'glm-4-flash' },
  { n: 'Moonshot',     url: 'https://api.moonshot.cn/v1/chat/completions', model: 'moonshot-v1-8b' },
  { n: '通义千问',      url: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', model: 'qwen-turbo' },
  { n: 'Ollama 本地',  url: 'http://localhost:11434/v1/chat/completions', model: 'qwen2.5:7b' },
  { n: '自定义',        url: '', model: '' }
];

/** 待办列表每页渲染条数；超出部分经「加载更多」增量追加，避免千条全量 DOM。 */
export const LIST_PAGE_SIZE = 100;

export const REPEAT_RULES = ['none', 'daily', 'weekly', 'monthly', 'yearly'];
export const REPEAT_LABEL = { none: '不重复', daily: '每天', weekly: '每周', monthly: '每月', yearly: '每年' };
export const REPEAT_LABEL_TO_KEY = Object.fromEntries(Object.entries(REPEAT_LABEL).map(([k, v]) => [v, k]));
