import { load, dump, JSON_SCHEMA } from 'js-yaml';

const currentVersion = 1;

export function parseDefinition(text) {
  const result = { front: {}, persona: '', formatVersion: currentVersion, errors: [] };
  const opening = typeof text === 'string' && /^(?:\uFEFF)?---(?:\r?\n|$)/.exec(text);
  if (!opening) {
    result.errors.push('定义格式不对（缺少 frontmatter）');
    return result;
  }
  const rest = text.slice(opening[0].length);
  const closing = /(?:^|\n)---(?:\r?\n|$)/.exec(rest);
  if (!closing) {
    result.errors.push('frontmatter 缺少结束标记 ---');
    return result;
  }
  result.persona = rest.slice(closing.index + closing[0].length);
  try {
    const front = load(rest.slice(0, closing.index), { schema: JSON_SCHEMA });
    if (!front || typeof front !== 'object' || Array.isArray(front)) {
      result.errors.push('frontmatter 必须是 YAML 映射');
      return result;
    }
    result.front = front;
    if (Object.hasOwn(front, 'formatVersion')) {
      const version = front.formatVersion;
      result.formatVersion = Number.isSafeInteger(version) ? version : null;
      if (!Number.isSafeInteger(version) || version < 1) result.errors.push('formatVersion 必须是正整数');
      else if (version > currentVersion) result.errors.push('文件由更新版本生成');
    }
    for (const key of ['name', 'role', 'tagline']) {
      const value = front[key];
      if (value === undefined || typeof value === 'string') continue;
      if (!value || typeof value !== 'object' || Array.isArray(value) ||
          Object.entries(value).some(([lang, label]) => !['zh', 'en'].includes(lang) || typeof label !== 'string')) {
        result.errors.push(key + ' 必须是文本或中英文字段');
      }
    }
    for (const key of ['slug', 'avatar', 'model']) {
      if (front[key] !== undefined && typeof front[key] !== 'string') result.errors.push(key + ' 必须是文本');
    }
    if (front.tools !== undefined && (!Array.isArray(front.tools) || front.tools.some(t => typeof t !== 'string'))) {
      result.errors.push('tools 必须是工具名称数组');
    }
  } catch (err) {
    result.errors.push('YAML 解析失败：' + err.reason);
  }
  return result;
}

export function serializeDefinition(assistant) {
  const front = {
    formatVersion: currentVersion,
    name: assistant.name,
    slug: assistant.slug,
    avatar: assistant.avatarSrc ?? assistant.avatar ?? '',
    tagline: assistant.tagline || { zh: '', en: '' },
    role: assistant.role || { zh: '', en: '' },
    model: assistant.model || '',
    tools: assistant.tools || [],
  };
  return `---\n${dump(front, { lineWidth: 200 })}---\n${assistant.persona ?? ''}`;
}
