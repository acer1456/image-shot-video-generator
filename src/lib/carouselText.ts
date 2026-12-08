const CJK = /[㐀-鿿豈-﫿]/

/**
 * 解析貼上的輪播文字：`---` 或「**輪播 01**」這類標題行切開每張，
 * 含中文的行進副字幕、其餘進英文主字幕；*斜體* 行（作品資訊等）略過。
 */
export function parseCarouselText(input: string): Array<{ en: string; zh: string }> {
  const blocks: string[][] = [[]]
  for (const raw of input.split(/\r?\n/)) {
    const line = raw.trim()
    const isSeparator = /^(-{3,}|\*{3,}|_{3,})$/.test(line)
    const isHeader = /^\*\*[^*]+\*\*$/.test(line) || /^#{1,6}\s/.test(line) || /^輪播\s*\d+\s*[:：]?$/.test(line)
    if (isSeparator || isHeader) { blocks.push([]); continue }
    if (!line || /^[*_][^*_].*[*_]$/.test(line)) continue
    blocks[blocks.length - 1].push(line)
  }
  return blocks
    .map(lines => ({
      en: lines.filter(l => !CJK.test(l)).join(' '),
      zh: lines.filter(l => CJK.test(l)).join(''),
    }))
    .filter(s => s.en || s.zh)
}
