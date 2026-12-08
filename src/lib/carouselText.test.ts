// 跑法：npm test
import assert from 'node:assert'
import test from 'node:test'
import { parseCarouselText } from './carouselText'

test('依標題與 --- 切張，中英分開，略過斜體作品資訊', () => {
  const text = `**輪播 01**

He hasn't left yet.

他還沒有離開。

---

**輪播 02**

But she's already trying to keep a part of him.

她卻已經想留住他的一部分。


*The Shadow, c. 1909*

*Edmund Blair Leighton (1852–1922)*`
  assert.deepStrictEqual(parseCarouselText(text), [
    { en: "He hasn't left yet.", zh: '他還沒有離開。' },
    { en: "But she's already trying to keep a part of him.", zh: '她卻已經想留住他的一部分。' },
  ])
})

test('沒有標題、只用 --- 分隔也可以', () => {
  assert.deepStrictEqual(parseCarouselText('A\n甲\n---\nB\n乙'), [{ en: 'A', zh: '甲' }, { en: 'B', zh: '乙' }])
})
