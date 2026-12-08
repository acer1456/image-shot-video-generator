// 跑法：npm test
import assert from 'node:assert'
import test from 'node:test'
import { beatsToCameraPoints, isSameCamera } from './cameraTemplates'
import { timeOfPoint } from './canvas'
import type { CameraPoint, ImageBox, LineSpan } from '@/types'

const IMAGE = { width: 1000, height: 1000 }
const FULL: ImageBox = { left: 0, top: 0, right: 1, bottom: 1 }
const A: ImageBox = { left: 0.1, top: 0.1, right: 0.3, bottom: 0.3 }
const B: ImageBox = { left: 0.6, top: 0.5, right: 0.9, bottom: 0.8 }
const total = (points: CameraPoint[]) => points.reduce((sum, p) => sum + p.moveDuration + p.holdDuration, 0)
const near = (a: number, b: number, eps = 0.06) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`)

test('框相同的連續句共用一個鏡頭；換鏡頭從上一句講完開始移動；最後留白 1 秒', () => {
  const spans: LineSpan[] = [{ start: 0, end: 2 }, { start: 2.3, end: 4 }, { start: 4.3, end: 6 }, { start: 6.3, end: 8 }, { start: 8.3, end: 10 }]
  const points = beatsToCameraPoints(IMAGE, [FULL, FULL, A, A, B], spans, 10)
  assert.equal(points.length, 3)
  assert.equal(points[0].move, 'jump')
  assert.deepEqual([points[0].x, points[0].y, points[0].zoom], [0.5, 0.5, 1])
  // 鏡頭 2 從第 2 句講完（4 秒）開始移動，鏡頭 3 從第 4 句講完（8 秒）開始
  near(points[0].moveDuration + points[0].holdDuration, 4)
  near(points[0].moveDuration + points[0].holdDuration + points[1].moveDuration + points[1].holdDuration, 8)
  assert.ok(points[1].moveDuration <= 1.8 && points[1].holdDuration >= 1)
  near(total(points), 11)
})

test('總長不超過 90 秒：留白被夾住；語音本身超過也不剪', () => {
  near(total(beatsToCameraPoints(IMAGE, [FULL], [{ start: 0, end: 89 }], 89.5)), 90)
  near(total(beatsToCameraPoints(IMAGE, [FULL], [{ start: 0, end: 95 }], 95)), 95)
})

test('超過 20 秒的鏡頭在原地補點，時間不被 normalizePoint 夾掉', () => {
  const points = beatsToCameraPoints(IMAGE, [FULL], [{ start: 0, end: 45 }], 45)
  assert.ok(points.length >= 3)
  assert.ok(points.every(p => isSameCamera(points[0], p)))
  near(total(points), 46)
})

test('太短的鏡頭略過；略過後前後同一個框就合併', () => {
  const spans: LineSpan[] = [{ start: 0, end: 3 }, { start: 3.2, end: 3.6 }, { start: 3.8, end: 7 }]
  const dropped = beatsToCameraPoints(IMAGE, [FULL, A, B], spans, 7)
  assert.equal(dropped.length, 2)
  assert.ok(isSameCamera(dropped[1], beatsToCameraPoints(IMAGE, [B], [{ start: 0, end: 1 }], 1)[0]))
  const merged = beatsToCameraPoints(IMAGE, [A, B, A], spans, 7)
  assert.equal(merged.length, 1)
})

test('鏡頭時間軸和真實語音對得上：每個鏡頭抵達的時間落在該句開口後不久', () => {
  const spans: LineSpan[] = [{ start: 0, end: 3 }, { start: 3.4, end: 6 }, { start: 6.4, end: 9 }]
  const points = beatsToCameraPoints(IMAGE, [FULL, A, B], spans, 9)
  for (const i of [1, 2]) {
    const arrive = timeOfPoint(points, i)
    assert.ok(arrive >= spans[i].start && arrive <= spans[i].start + 1.6, `鏡頭 ${i} 在 ${arrive} 秒到位`)
  }
})
