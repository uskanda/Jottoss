/** 入力欄のタグを分ける。空白・カンマ・読点のどれで区切ってもよい。 */
export const splitTags = (text: string): string[] => [...new Set(text.split(/[\s,、]+/).filter(Boolean))];

export const tagText = (tags: string[]): string => tags.map((t) => `#${t}`).join(" ");
