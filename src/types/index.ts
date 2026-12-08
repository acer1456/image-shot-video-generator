export interface CaptionData {
  text: string
  subtitle: string
  x: number
  y: number
  scale: number
  subtitleScale: number
  fontFamily: string
  subtitleFontFamily: string
  boxScaleX: number
  boxScaleY: number
  // ── Text colour / stroke（與旁白字幕卡片同等的樣式參數）──
  textColor: string
  subTextColor: string
  strokeEnabled: boolean
  strokeColor: string
  strokeWidth: number   // px，以 1080 輸出寬為基準
  // ── Shadow box ─────────────────────
  shadowColor: string
  shadowAlpha: number
  shadowBoxVisible: boolean
  // ── Text shadow（與旁白字幕卡片相同的參數模型：開關＋模糊＋透明度，主副共用）──
  textShadowEnabled: boolean
  textShadowBlur: number     // 0–24 px
  textShadowOpacity: number  // 0–1
}

export type CardFrame =
  | 'none' | 'thin' | 'double' | 'polaroid'
  | 'museum' | 'versailles' | 'baroque' | 'rococo' | 'neoclassic' | 'empire'   // 浮雕金框，見 lib/frameOrnate.ts

/**
 * 輪播的封面／封底卡片：整張畫作加框置於模糊背景上。
 * 掛在 CameraPoint 上，所以文字（標題、畫家、logo…）全部是既有的 caption，
 * 可拖曳、可用 CaptionEditor 編輯；x/y/zoom 對卡片無意義。
 */
export interface CarouselCard {
  kind: 'cover' | 'outro'
  frame: CardFrame
  frameColor: string
  imageWidth: number   // 畫作佔畫布寬度比例 0.4–0.95
  imageY: number       // 畫作中心垂直位置 0–1
}

/** AI 輪播解析的附帶資料：給創作者邊看邊改，不放進圖片；隨專案存檔 */
export interface CarouselNotes {
  plan: string
  research: string
  sources: Array<{ name: string; url: string; note: string }>
}

/** AI 輪播解析的一張：原圖上的框（0–1 正規化）＋英文句＋中文翻譯 */
export interface CarouselInsight {
  box: ImageBox
  en: string
  zh: string
}

/** 原圖上的框，0–1 正規化，左上角 (0,0)、右下角 (1,1) */
export interface ImageBox { left: number; top: number; right: number; bottom: number }

/** 一句旁白在語音裡的起訖秒數（第一個字開口到最後一個字講完，不含句間停頓） */
export interface LineSpan { start: number; end: number }

export interface CameraPoint {
  x: number
  y: number
  zoom: number
  move: 'slide' | 'jump'
  moveDuration: number
  holdDuration: number
  caption: CaptionData
  extraCaptions?: CaptionData[]
  /** 只有輪播的封面／封底會有；影片鏡頭永遠沒有 */
  card?: CarouselCard
}

// 疊加圖片：以輸出畫面（canvas）座標定位的貼圖，如 NLE 的 PiP 層
export interface ImageOverlay {
  id: string
  name: string
  dataUrl: string
  x: number          // 中心點，0–1（輸出畫面座標）
  y: number
  scale: number      // 寬度 = scale × 輸出寬
  opacity: number    // 0–1
  startTime: number  // 秒
  duration: number   // 秒
}

export interface MosaicStrokePoint {
  x: number
  y: number
}

// 馬賽克筆刷：以原圖座標保存，不跟著 9:16 輸出畫面座標移動
export interface MosaicStroke {
  id: string
  brushSize: number
  points: MosaicStrokePoint[]
}

export interface BackgroundSettings {
  mode: 'color' | 'blur'
  color: string
  blur: number
}

export interface SafeAreaVisibility {
  ig: boolean
  shorts: boolean
  tiktok: boolean
}

export interface TimelineItem {
  type: 'move' | 'hold' | 'caption'
  pointIndex: number
  start: number
  end: number
  label: string
}

export interface Camera {
  cx: number
  cy: number
  zoom: number
}

export type ActiveTab = 'camera' | 'caption' | 'assist'

export interface ProjectData {
  app: string
  version: number
  name: string
  savedAt: string
  output: { width: number; height: number; ratio: string }
  image: { dataUrl: string; width: number; height: number } | null
  backgroundSettings: BackgroundSettings
  activeIndex: number
  activeTab: ActiveTab
  points: CameraPoint[]
  narrationInputText?: string
  narrationTrack?: NarrationTrack | null
  subtitleCues?: SubtitleCue[]
  mosaicStrokes?: MosaicStroke[]
  showMosaicInOutput?: boolean
  /** IG 輪播投影片：沿用 CameraPoint（x/y/zoom/caption），move 與時長欄位不使用。 */
  carouselSlides?: CameraPoint[]
  carouselBackground?: BackgroundSettings
  carouselNotes?: CarouselNotes | null
}

export type EditorMode = 'video' | 'carousel'

export interface DragState {
  type: 'move' | 'resize' | 'captionMove' | 'captionFontResize' | 'captionBoxWidth' | 'captionBoxHeight' | 'subtitleMove' | 'overlayMove' | 'overlayResize'
  index: number
  captionIndex?: number  // 0 = primary caption, 1+ = extraCaptions[captionIndex-1]
  offsetX?: number       // image-space offset for move-handle drag
  offsetY?: number
  overlayId?: string     // for overlayMove / overlayResize
}

export interface SnapGuide {
  x: boolean
  y: boolean
}

export interface NarrationSegment {
  id: string
  text: string
  startTime: number       // position in timeline (seconds)
  duration: number        // audio duration (seconds)
  audioData?: Float32Array
  samplingRate?: number
}

export interface NarrationWordTimestamp {
  word: string
  startTime: number
  duration: number
  segmentId?: string
}

export interface NarrationPhonemeTimestamp {
  phoneme: string
  startTime: number
  duration: number
  segmentId?: string
}

export interface NarrationAudioSegment {
  id: string
  text: string
  startTime: number
  duration: number
  audioData?: Float32Array
  samplingRate?: number
  pauseAfterMs: number
  wordStartIndex: number
  wordEndIndex: number
}

export interface NarrationTrack {
  id: string
  text: string
  voice: string
  speed: number
  pauseIntensity: number
  startTime: number
  duration: number
  audioData?: Float32Array
  samplingRate?: number
  segments: NarrationAudioSegment[]
  words: NarrationWordTimestamp[]
  phonemes: NarrationPhonemeTimestamp[]
}

export interface SubtitleStyle {
  fontFamily: string      // CSS font-family string
  fontSizeRatio: number   // fraction of canvas.width, e.g. 0.055
  shadowEnabled: boolean
  shadowBlur: number      // 0–24 px
  shadowOpacity: number   // 0–1
  subtitlePosition: { x: number; y: number }  // normalized 0–1
  color: string           // 主字幕文字顏色
  translationScale: number // 副（翻譯）字幕相對主字幕的大小，0.5–1
  strokeEnabled: boolean  // 文字描邊
  strokeColor: string
  strokeWidth: number     // px（以 1080 寬為基準）
  backgroundEnabled: boolean  // 半透明背景條
  backgroundOpacity: number   // 0–1
}

export interface SubtitleCue {
  id: string
  narrationId: string
  segmentId?: string
  text: string
  translation: string
  startTime: number
  duration: number
  style: SubtitleStyle
  wordStartIndex: number
  wordEndIndex: number
}

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  fontFamily: "Georgia, 'Times New Roman', serif",
  fontSizeRatio: 0.055,
  shadowEnabled: true,
  shadowBlur: 10,
  shadowOpacity: 0.9,
  subtitlePosition: { x: 0.5, y: 0.87 },
  color: '#ffffff',
  translationScale: 0.72,
  strokeEnabled: false,
  strokeColor: '#000000',
  strokeWidth: 4,
  backgroundEnabled: false,
  backgroundOpacity: 0.45,
}
