// 跑法：npm test
import assert from 'node:assert'
import test from 'node:test'
import { checkStory, normalizeStoryResult, storyLineRange } from './NarrationAIPanel'
import { parseNarrationInput } from '@/lib/narration'

const FULL = { left: 0, top: 0, right: 1, bottom: 1 }
const line = (en: string, zh: string, box = FULL) => ({ en, zh, shot: '全景', ...box })

test('句數換算：15–90 秒每個目標長度，下限都不超過上限', () => {
  for (let t = 15; t <= 90; t++) {
    const { minLines, maxLines } = storyLineRange(Math.round(t * 0.8), t)
    assert.ok(minLines >= 4 && minLines <= maxLines, `${t} 秒：${minLines}–${maxLines}`)
  }
})

test('AI 旁白：每句一個框，旁白欄解析出的句數和框數一致（換行併成一行）', () => {
  const story = normalizeStoryResult({
    lines: [line('Look at her\nhands.', '看看她的\n手。'), line('She waits.', '她在等。', { left: 0.6, top: 0.2, right: 0.2, bottom: 0.5 })],
  })
  assert.equal(parseNarrationInput(story.narrationInputText).lines.length, story.lineBoxes.length)
  assert.equal(story.lines[0].en, 'Look at her hands.')
  // 左右顛倒的框會被轉正
  assert.deepEqual(story.lineBoxes[1], { left: 0.2, top: 0.2, right: 0.6, bottom: 0.5 })
})

test('AI 旁白檢查：英文含中文、缺中文字幕、框太小、第一句不是全景、太長都抓得到', () => {
  const ok = normalizeStoryResult({ lines: [line('Why is she alone?', '她為什麼一個人？'), line('Look closer.', '再看仔細一點。', { left: 0.4, top: 0.4, right: 0.6, bottom: 0.6 })] })
  assert.deepEqual(checkStory(ok, 40), [])

  const bad = normalizeStoryResult({ lines: [
    line('She is 蒙娜麗莎.', '她是蒙娜麗莎。', { left: 0.4, top: 0.4, right: 0.6, bottom: 0.6 }),
    line('Look closer.', 'Look', { left: 0.5, top: 0.5, right: 0.55, bottom: 0.55 }),
  ] })
  const problems = checkStory(bad, 40).join('\n')
  assert.match(problems, /第 1 句的 en 含中文字/)
  assert.match(problems, /第 2 句的 zh 沒有繁體中文/)
  assert.match(problems, /第 2 句的框太小/)
  assert.match(problems, /第 1 句的框應該是全景/)

  const still = normalizeStoryResult({ lines: Array.from({ length: 4 }, () => line('She waits.', '她在等。')) })
  assert.match(checkStory(still, 40).join('\n'), /每一句都是全景/)

  const long = normalizeStoryResult({ lines: Array.from({ length: 30 }, () => line('This is a fairly long sentence about the painting here.', '這是一句關於畫作的長句子。')) })
  assert.match(checkStory(long, 90).join('\n'), /旁白預估約 \d+ 秒，超過上限 90 秒/)
})
