import { useRef, useCallback, useState, useEffect, useMemo } from 'react'
import { ThemeProvider } from 'next-themes'
import CanvasEditor from '@/components/canvas/CanvasEditor'
import TimelinePanel from '@/components/panel/TimelinePanel'
import type { TimelinePanelHandle } from '@/components/panel/TimelinePanel'
import AiGeneratePanel from '@/components/panel/AiGeneratePanel'
import { MasterworkPickerModal } from '@/components/panel/MasterworkPickerModal'
import { AppToolbar } from '@/components/panel/AppToolbar'
import { CanvasSection } from '@/components/canvas/CanvasSection'
import { EditorSidebar } from '@/components/panel/EditorSidebar'
import { CarouselPanel } from '@/components/panel/CarouselPanel'
import { CarouselNotesPanel } from '@/components/panel/CarouselNotesPanel'
import { CarouselTextChatPanel } from '@/components/panel/CarouselTextChatPanel'
import { CarouselPastePanel } from '@/components/panel/CarouselPastePanel'
import { NarrationSidebar, type NarrationSidebarHandle } from '@/components/panel/NarrationSidebar'
import type { NarrationAICameraResult, NarrationAIStoryResult, StoryArtwork } from '@/components/panel/NarrationAIPanel'
import { ImmersiveOverlay } from '@/components/ImmersiveOverlay'
import { Button } from '@/components/ui/button'
import { useAppStore, normalizePoint } from '@/hooks/useAppStore'
import { useAutosave } from '@/hooks/useAutosave'
import { useHistory } from '@/hooks/useHistory'
import { useProjectIO } from '@/hooks/useProjectIO'
import { useVideoRender } from '@/hooks/useVideoRender'
import { CAROUSEL_OUTPUT, useCarouselSlides } from '@/hooks/useCarouselSlides'
import type { CameraPoint, CaptionData, DragState, EditorMode, ImageBox, ImageOverlay, LineSpan, MosaicStroke, NarrationTrack, SubtitleCue, SubtitleStyle } from '@/types'
import { beatsToCameraPoints } from '@/lib/cameraTemplates'
import { fileToOverlayDataUrl, getOverlayImage, pruneOverlayImageCache } from '@/lib/overlays'
import { OUTPUT_W, clamp, normalizeProjectName, nextFrame } from '@/lib/utils'
import { composeFrame, drawChrome, sceneDuration, timeOfPoint, type Scene } from '@/lib/canvas'
import {
  getActiveSubtitleCue,
  getNarrationDuration,
  getSubtitleRenderText,
  scheduleNarrationAudio,
  stopNarrationAudio,
} from '@/lib/narration'

function AppInner() {
  const store = useAppStore()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const loadProjectInputRef = useRef<HTMLInputElement>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const dragStateRef = useRef<DragState | null>(null)
  const currentTimeRef = useRef(0)
  const previewCancelRef = useRef(false)
  const timelinePanelRef = useRef<TimelinePanelHandle>(null)
  const narrationSidebarRef = useRef<NarrationSidebarHandle>(null)
  // 一鍵影片：AI 每句選好的框，等語音有真實時間才換成鏡頭；只用一次，之後重配語音不會蓋掉手調的鏡頭
  // shortcut: 只放記憶體，重新整理就沒了（改用「AI 配鏡頭」補）；要保留再存進專案檔
  const pendingLineBoxesRef = useRef<ImageBox[] | null>(null)
  const [snapGuide, setSnapGuide] = useState({ x: false, y: false })
  const [forceRedraw, setForceRedraw] = useState(0)
  const [currentTime, setCurrentTime] = useState(0)
  const [isImmersiveMode, setIsImmersiveMode] = useState(false)
  const [isImmersiveLeaving, setIsImmersiveLeaving] = useState(false)
  const [isAiPanelOpen, setIsAiPanelOpen] = useState(false)
  const [isMasterworkPickerOpen, setIsMasterworkPickerOpen] = useState(false)
  // 名畫庫選的畫作資訊，給一鍵影片預填；換成別的圖或載入專案就清掉
  const [artwork, setArtwork] = useState<StoryArtwork | null>(null)
  const [activeCaptionIndex, setActiveCaptionIndex] = useState(0)
  const [isTimelineExpanded, setIsTimelineExpanded] = useState(false)
  const [narrationTrack, setNarrationTrack] = useState<NarrationTrack | null>(null)
  const [subtitleCues, setSubtitleCues] = useState<SubtitleCue[]>([])
  const [imageOverlays, setImageOverlays] = useState<ImageOverlay[]>([])
  const [overlaysLocked, setOverlaysLocked] = useState(false)
  const [mosaicStrokes, setMosaicStrokes] = useState<MosaicStroke[]>([])
  const [showMosaicInOutput, setShowMosaicInOutput] = useState(true)
  const [isMosaicPaintMode, setIsMosaicPaintMode] = useState(false)
  const [activeSubtitleId, setActiveSubtitleId] = useState<string | null>(null)
  const [narrationInputText, setNarrationInputText] = useState('')
  const [isNarrationCollapsed, setIsNarrationCollapsed] = useState(() => typeof window !== 'undefined' && window.innerWidth < 1024)
  const [isEditorSidebarCollapsed, setIsEditorSidebarCollapsed] = useState(() => typeof window !== 'undefined' && window.innerWidth < 1024)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const narrationSourcesRef = useRef<AudioBufferSourceNode[]>([])
  // 輪播模式：獨立的 4:5 投影片清單，與影片鏡頭互不干擾
  const [editorMode, setEditorMode] = useState<EditorMode>('video')
  const carousel = useCarouselSlides()

  useEffect(() => { setActiveCaptionIndex(0) }, [store.activeIndex, carousel.activeIndex])

  // 疊加圖被刪除後，釋放其在模組快取中殘留的已解碼圖片（否則反覆新增/刪除會使記憶體無上限成長）
  useEffect(() => {
    pruneOverlayImageCache(new Set(imageOverlays.map(o => o.id)))
  }, [imageOverlays])

  // __DEBUG_HEAP__ 臨時：拖曳疊加圖時每秒印出 JS heap，確認是否有殘留成長。確認後即刪。
  useEffect(() => {
    const id = setInterval(() => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const mem = (performance as any).memory
      if (mem) console.log('[HEAP]', Math.round(mem.usedJSHeapSize / 1048576), 'MB  overlays:', imageOverlays.length)
    }, 1000)
    return () => clearInterval(id)
  }, [imageOverlays.length])

  const triggerRedraw = useCallback(() => setForceRedraw(n => n + 1), [])

  const releasePreviewNarrationAudio = useCallback(() => {
    stopNarrationAudio(narrationSourcesRef)
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      audioCtxRef.current.close().catch(() => undefined)
    }
    audioCtxRef.current = null
  }, [])

  const handleNarrationTrackChange = useCallback((track: NarrationTrack | null) => {
    releasePreviewNarrationAudio()
    setNarrationTrack(track)
  }, [releasePreviewNarrationAudio])

  const { loadingPainting, loadImageFromUrl, saveProject, loadProject } = useProjectIO(store, triggerRedraw, {
    narrationInputText,
    narrationTrack,
    subtitleCues,
    imageOverlays,
    overlaysLocked,
    mosaicStrokes,
    showMosaicInOutput,
    carouselSlides: carousel.slides,
    carouselBackground: carousel.background,
    carouselNotes: carousel.notes,
    setNarrationInputText,
    setNarrationTrack,
    setSubtitleCues,
    setImageOverlays,
    setOverlaysLocked,
    setMosaicStrokes,
    setShowMosaicInOutput,
    setCarouselSlides: carousel.setSlides,
    setCarouselBackground: carousel.setBackground,
    setCarouselNotes: carousel.setNotes,
  })
  const { showRestoreModal, pendingRestore, handleRestoreAutosave, handleDiscardAutosave } = useAutosave({
    store,
    narrationInputText,
    narrationTrack,
    subtitleCues,
    imageOverlays,
    overlaysLocked,
    mosaicStrokes,
    showMosaicInOutput,
    carouselSlides: carousel.slides,
    carouselBackground: carousel.background,
    carouselNotes: carousel.notes,
    setNarrationInputText,
    setNarrationTrack,
    setSubtitleCues,
    setImageOverlays,
    setOverlaysLocked,
    setMosaicStrokes,
    setShowMosaicInOutput,
    setCarouselSlides: carousel.setSlides,
    setCarouselBackground: carousel.setBackground,
    setCarouselNotes: carousel.setNotes,
    triggerRedraw,
  })

  // 一份 Scene 描述整支影片。顯示與否已解析成資料，所以縮圖、時間軸長度、
  // 之後的預覽都看到同一件事。見 CONTEXT.md 的 Scene。
  const scene = useMemo<Scene>(() => ({
    image: store.image ? { width: store.image.width, height: store.image.height, source: store.image } : null,
    background: store.backgroundSettings,
    points: store.points,
    cues: store.showNarrationInOutput ? subtitleCues : [],
    overlays: imageOverlays,
    mosaic: showMosaicInOutput ? mosaicStrokes : [],
    showCameraCaptions: store.showCameraCaptionsInOutput,
    audioEnd: store.showNarrationInOutput && narrationTrack
      ? narrationTrack.startTime + getNarrationDuration(narrationTrack)
      : 0,
  }), [
    store.image, store.backgroundSettings, store.points, store.showNarrationInOutput,
    store.showCameraCaptionsInOutput, subtitleCues, imageOverlays, mosaicStrokes,
    showMosaicInOutput, narrationTrack,
  ])

  const totalDuration = useMemo(() => sceneDuration(scene), [scene])

  // ---------- 返回上一步 ----------
  // 這五樣＋背景就是「專案內容」，全部走不可變更新，所以整包記快照很便宜。
  const historyDoc = useMemo(() => ({
    points: store.points,
    backgroundSettings: store.backgroundSettings,
    narrationTrack,
    subtitleCues,
    imageOverlays,
    mosaicStrokes,
    carouselSlides: carousel.slides,
    carouselBackground: carousel.background,
  }), [store.points, store.backgroundSettings, narrationTrack, subtitleCues, imageOverlays, mosaicStrokes, carousel.slides, carousel.background])

  const restoreSnapshot = useCallback((snapshot: typeof historyDoc) => {
    store.setPoints(snapshot.points)
    store.setActiveIndex(index => Math.min(index, snapshot.points.length - 1))
    store.setBackgroundSettings(snapshot.backgroundSettings)
    handleNarrationTrackChange(snapshot.narrationTrack)
    setSubtitleCues(snapshot.subtitleCues)
    setImageOverlays(snapshot.imageOverlays)
    setMosaicStrokes(snapshot.mosaicStrokes)
    carousel.setSlides(snapshot.carouselSlides)
    carousel.setActiveIndex(index => Math.min(index, snapshot.carouselSlides.length - 1))
    carousel.setBackground(snapshot.carouselBackground)
    triggerRedraw()
  }, [store, handleNarrationTrackChange, triggerRedraw, carousel.setSlides, carousel.setActiveIndex, carousel.setBackground])

  const { undo, redo, canUndo, canRedo } = useHistory(historyDoc, restoreSnapshot)

  // ---------- Canvas drawing helpers exposed to parent ----------
  const getCanvas = useCallback((): HTMLCanvasElement | null => {
    if (canvasRef.current) return canvasRef.current
    const el = document.querySelector('canvas') as HTMLCanvasElement | null
    canvasRef.current = el
    return el
  }, [])

  const { renderVideo, renderProgress } = useVideoRender({
    store,
    getCanvas,
    triggerRedraw,
    narrationTrack,
    subtitleCues,
    imageOverlays,
    mosaicStrokes,
    showMosaic: showMosaicInOutput,
    showNarration: store.showNarrationInOutput,
    showCameraCaptions: store.showCameraCaptionsInOutput,
  })

  // ---------- 疊加圖片 ----------
  const handleOverlayImageFile = useCallback(async (file: File) => {
    try {
      const dataUrl = await fileToOverlayDataUrl(file)
      const overlay: ImageOverlay = {
        id: crypto.randomUUID(),
        name: file.name.replace(/\.[^.]+$/, '') || '圖片',
        dataUrl,
        x: 0.5,
        y: 0.35,
        scale: 0.4,
        opacity: 1,
        startTime: Math.max(0, currentTimeRef.current),
        duration: 4,
      }
      getOverlayImage(overlay, triggerRedraw)
      setImageOverlays(prev => [...prev, overlay])
      triggerRedraw()
    } catch (err) {
      alert(err instanceof Error ? err.message : '疊加圖片載入失敗')
    }
  }, [triggerRedraw])

  const handleOverlayChange = useCallback((id: string, patch: Partial<ImageOverlay>) => {
    setImageOverlays(prev => prev.map(overlay => overlay.id === id ? { ...overlay, ...patch } : overlay))
    triggerRedraw()
  }, [triggerRedraw])

  const handleImageOverlaysChange = useCallback((overlays: ImageOverlay[]) => {
    for (const overlay of overlays) getOverlayImage(overlay, triggerRedraw)
    setImageOverlays(overlays)
    triggerRedraw()
  }, [triggerRedraw])

  const handleMosaicStrokeChange = useCallback((stroke: MosaicStroke) => {
    setMosaicStrokes(prev => {
      const index = prev.findIndex(item => item.id === stroke.id)
      if (index === -1) return [...prev, stroke]
      return prev.map(item => item.id === stroke.id ? stroke : item)
    })
    triggerRedraw()
  }, [triggerRedraw])

  const drawTimelineTime = useCallback((time: number, guides: boolean) => {
    const canvas = getCanvas()
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    // 與匯出完全同一支呼叫；輔助線是另外疊上去的一趟
    const state = composeFrame(scene, time, ctx)
    if (guides && store.showCaptionBox) {
      drawChrome(scene, time, ctx, {
        activeCaptionIndex: 0,
        captionBox: store.showCaptionBox,
        snapGuide,
        overlayGuides: false,
      })
    }
    if (state) store.setActiveIndex(state.pointIndex)
  }, [getCanvas, scene, store, snapGuide])

  const getPointFocusTime = useCallback(
    (pointIndex: number) => timeOfPoint(store.points, pointIndex),
    [store.points],
  )

  const selectPointAndSyncTimeline = useCallback((pointIndex: number) => {
    if (pointIndex < 0) {
      store.setActiveIndex(-1)
      triggerRedraw()
      return
    }
    if (pointIndex >= store.points.length) return
    previewCancelRef.current = true
    store.setIsPreviewing(false)
    store.setActiveIndex(pointIndex)
    const t = getPointFocusTime(pointIndex)
    drawTimelineTime(t, store.showGuidesInPreview)
    timelinePanelRef.current?.setTimeCursor(t)
    timelinePanelRef.current?.revealTime(t)
    currentTimeRef.current = t
    setCurrentTime(t)
    triggerRedraw()
  }, [store, getPointFocusTime, drawTimelineTime, triggerRedraw])

  const selectSubtitleAndSyncTimeline = useCallback((id: string | null) => {
    setActiveSubtitleId(id)
    const cue = id ? subtitleCues.find(c => c.id === id) : null
    if (!cue) return
    previewCancelRef.current = true
    store.setIsPreviewing(false)
    const t = cue.startTime
    drawTimelineTime(t, store.showGuidesInPreview)
    timelinePanelRef.current?.setTimeCursor(t)
    timelinePanelRef.current?.revealTime(t)
    currentTimeRef.current = t
    setCurrentTime(t)
    triggerRedraw()
  }, [store, subtitleCues, drawTimelineTime, triggerRedraw])

  // ---------- Preview ----------
  const previewPath = useCallback(async () => {
    if (!store.image || !store.points.length || store.isRendering || editorMode === 'carousel') return
    previewCancelRef.current = false
    store.setIsPreviewing(true)
    // Start from current cursor position (not always from 0)
    const startTime = currentTimeRef.current >= totalDuration ? 0 : currentTimeRef.current
    // Schedule narration audio from the start position
    if (store.showNarrationInOutput) {
      scheduleNarrationAudio(narrationTrack, startTime, audioCtxRef, narrationSourcesRef)
    } else {
      stopNarrationAudio(narrationSourcesRef)
    }
    const wallStart = performance.now()
    while (true) {
      if (previewCancelRef.current) break
      const elapsed = (performance.now() - wallStart) / 1000
      const t = Math.min(startTime + elapsed, totalDuration)
      drawTimelineTime(t, store.showGuidesInPreview)
      // Move cursor imperatively every frame — no React re-render needed
      timelinePanelRef.current?.setTimeCursor(t)
      timelinePanelRef.current?.revealTime(t, false)
      currentTimeRef.current = t
      // 播放中完全不碰 React state：游標與讀數都由 setTimeCursor 直接寫 DOM。
      // 之前每 66ms setCurrentTime 一次，會連帶重繪整個側欄的鏡頭清單。
      if (t >= totalDuration) break
      await nextFrame()
    }
    stopNarrationAudio(narrationSourcesRef)
    // Final accurate update for time display and cursor after playback ends
    setCurrentTime(currentTimeRef.current)
    timelinePanelRef.current?.setTimeCursor(currentTimeRef.current)
    store.setIsPreviewing(false)
    triggerRedraw()
  }, [store, totalDuration, drawTimelineTime, triggerRedraw, narrationTrack, editorMode])

  // ---------- Point management helpers ----------
  const handlePointAdd = useCallback((x: number, y: number) => {
    store.addPoint(x, y, store.points, store.lastCaptionStyle, store.lastCameraSettings)
    triggerRedraw()
  }, [store, triggerRedraw])

  const handlePointMove = useCallback((index: number, x: number, y: number) => {
    const next = store.updatePointField(index, 'x', x, store.points)
    store.updatePointField(index, 'y', y, next)
    triggerRedraw()
  }, [store, triggerRedraw])

  const handlePointResize = useCallback((index: number, zoom: number) => {
    store.updatePointField(index, 'zoom', zoom, store.points)
    store.rememberCameraSettings(index, store.points)
    triggerRedraw()
  }, [store, triggerRedraw])

  const handleCaptionMove = useCallback((index: number, captionIndex: number, x: number, y: number) => {
    const next = store.updateCaptionPosition(index, captionIndex, x, y, store.points)
    if (captionIndex === 0) store.rememberCaptionStyle(index, next)
  }, [store])

  const handleCaptionFontResize = useCallback((index: number, captionIndex: number, scale: number) => {
    if (captionIndex === 0) {
      const next = store.updateCaptionField(index, 'scale', scale, store.points)
      store.updateCaptionField(index, 'subtitleScale', scale, next)
      store.rememberCaptionStyle(index, next)
    } else {
      const extraIndex = captionIndex - 1
      const next = store.updateExtraCaptionField(index, extraIndex, 'scale', scale, store.points)
      store.updateExtraCaptionField(index, extraIndex, 'subtitleScale', scale, next)
    }
    triggerRedraw()
  }, [store, triggerRedraw])

  const handleCaptionBoxWidth = useCallback((index: number, captionIndex: number, boxScaleX: number) => {
    if (captionIndex === 0) {
      store.updateCaptionField(index, 'boxScaleX', boxScaleX, store.points)
    } else {
      store.updateExtraCaptionField(index, captionIndex - 1, 'boxScaleX', boxScaleX, store.points)
    }
    triggerRedraw()
  }, [store, triggerRedraw])

  const handleCaptionBoxHeight = useCallback((index: number, captionIndex: number, boxScaleY: number) => {
    if (captionIndex === 0) {
      store.updateCaptionField(index, 'boxScaleY', boxScaleY, store.points)
    } else {
      store.updateExtraCaptionField(index, captionIndex - 1, 'boxScaleY', boxScaleY, store.points)
    }
    triggerRedraw()
  }, [store, triggerRedraw])

  const handleUpdateCaption = useCallback(<K extends keyof CaptionData>(field: K, value: CaptionData[K]) => {
    if (store.activeIndex < 0) return
    if (activeCaptionIndex === 0) {
      const next = store.updateCaptionField(store.activeIndex, field, value, store.points)
      store.rememberCaptionStyle(store.activeIndex, next)
    } else {
      store.updateExtraCaptionField(store.activeIndex, activeCaptionIndex - 1, field, value, store.points)
    }
    triggerRedraw()
  }, [store, activeCaptionIndex, triggerRedraw])

  const handleUpdateHold = useCallback((value: number) => {
    if (store.activeIndex < 0) return
    store.updatePointField(store.activeIndex, 'holdDuration', value, store.points)
    triggerRedraw()
  }, [store, triggerRedraw])

  const handleAddCaption = useCallback(() => {
    if (store.activeIndex < 0) return
    const curExtrasLen = store.points[store.activeIndex]?.extraCaptions?.length || 0
    store.addExtraCaption(store.activeIndex, store.points)
    setActiveCaptionIndex(curExtrasLen + 1)
    triggerRedraw()
  }, [store, triggerRedraw])

  const handleDeleteCaption = useCallback((extraIndex: number) => {
    if (store.activeIndex < 0) return
    store.removeExtraCaption(store.activeIndex, extraIndex, store.points)
    setActiveCaptionIndex(0)
    triggerRedraw()
  }, [store, triggerRedraw])

  const handleUpdatePointField = useCallback(<K extends keyof CameraPoint>(index: number, field: K, value: CameraPoint[K]) => {
    const next = store.updatePointField(index, field, value, store.points)
    store.rememberCameraSettings(index, next)
    triggerRedraw()
  }, [store, triggerRedraw])

  const handleInsertAfter = useCallback((afterIndex: number) => {
    store.insertPointAfter(afterIndex, store.points, store.lastCaptionStyle, store.lastCameraSettings)
    triggerRedraw()
  }, [store, triggerRedraw])

  const handleDuplicatePoint = useCallback((index: number) => {
    store.duplicatePoint(index, store.points)
    triggerRedraw()
  }, [store, triggerRedraw])

  // 工具列一鍵影片：中英旁白填入左側旁白欄＋時間軸草稿字幕（不放鏡頭字幕）；每句的框等語音完成再由 handleNarrationTimed 換成鏡頭
  const handleAiNarration = useCallback((narrationText: string, cues: SubtitleCue[], lineBoxes: ImageBox[]) => {
    pendingLineBoxesRef.current = lineBoxes
    setNarrationInputText(narrationText)
    setSubtitleCues(cues)
    setActiveSubtitleId(cues[0]?.id ?? null)
    setIsNarrationCollapsed(false)
  }, [])

  // 把旁白字幕卡片的 SubtitleStyle 對應轉成鏡頭字幕（CaptionData）欄位，套用到目前選取的鏡頭
  const handleApplySubtitleStyleToCameraCaption = useCallback((style: SubtitleStyle) => {
    if (store.activeIndex < 0 || !store.points[store.activeIndex]) {
      alert('請先在時間軸或鏡頭列表選擇一個鏡頭')
      return
    }
    // 鏡頭字幕主字 = 56px × scale（以 1080 輸出寬為基準）；字幕卡片主字 = fontSizeRatio × 1080
    const scale = clamp(style.fontSizeRatio * OUTPUT_W / 56, 0.3, 3)
    // 副字 = 34px × scale × subtitleScale，要等於主字 × translationScale
    const subtitleScale = clamp(style.translationScale * 56 / 34, 0.3, 3)
    const patch: Partial<CaptionData> = {
      fontFamily: style.fontFamily,
      subtitleFontFamily: style.fontFamily,
      scale,
      subtitleScale,
      x: style.subtitlePosition.x,
      y: style.subtitlePosition.y,
      textColor: style.color,
      subTextColor: style.color,
      strokeEnabled: style.strokeEnabled,
      strokeColor: style.strokeColor,
      strokeWidth: style.strokeWidth,
      shadowBoxVisible: style.backgroundEnabled,
      shadowColor: '#000000',
      shadowAlpha: style.backgroundOpacity,
      // 陰影參數模型已與字幕卡片一致，直接一對一對應
      textShadowEnabled: style.shadowEnabled,
      textShadowBlur: style.shadowBlur,
      textShadowOpacity: style.shadowOpacity,
    }
    let next = store.points
    for (const [field, value] of Object.entries(patch)) {
      next = store.updateCaptionField(store.activeIndex, field as keyof CaptionData, value as never, next)
    }
    store.rememberCaptionStyle(store.activeIndex, next)
    triggerRedraw()
  }, [store, triggerRedraw])

  const handleNarrationAiStoryApply = useCallback((result: NarrationAIStoryResult) => {
    // 旁白欄的 AI 換了一份新稿：之前一鍵影片留下的框屬於舊稿
    pendingLineBoxesRef.current = null
    setNarrationInputText(result.narrationInputText)
  }, [])

  const applyCameraPoints = useCallback((newPoints: CameraPoint[]) => {
    store.setPoints(newPoints)
    store.setActiveIndex(newPoints.length ? 0 : -1)
    store.setActiveTab('camera')
    currentTimeRef.current = 0
    setCurrentTime(0)
    timelinePanelRef.current?.setTimeCursor(0)
    triggerRedraw()
  }, [store, triggerRedraw])

  const handleNarrationAiCameraApply = useCallback((result: NarrationAICameraResult) => {
    applyCameraPoints(result.points.map(point => {
      const rawPoint = {
        x: point.x,
        y: point.y,
        zoom: point.zoom,
        move: point.move,
        moveDuration: point.moveDuration,
        holdDuration: point.holdDuration,
        caption: {
          text: point.caption.text,
          subtitle: point.caption.subtitle,
          x: point.caption.x ?? point.caption.captionX ?? 0.5,
          y: point.caption.y ?? point.caption.captionY ?? 0.85,
        },
      } as unknown as Parameters<typeof normalizePoint>[0]
      return normalizePoint(rawPoint)
    }))
  }, [applyCameraPoints])

  // 語音有了真實時間（旁白欄 TTS／上傳對齊，或一鍵影片呼叫的同一套）→ 把待用的框換成鏡頭
  const handleNarrationTimed = useCallback((spans: LineSpan[], audioEnd: number) => {
    const boxes = pendingLineBoxesRef.current
    if (!boxes || !store.image) return ''
    pendingLineBoxesRef.current = null
    if (boxes.length !== spans.length) {
      return '旁白句數和 AI 選景對不上（稿子增刪過句子？），鏡頭沒有自動配，可以用「AI 配鏡頭」補'
    }
    applyCameraPoints(beatsToCameraPoints(store.image, boxes, spans, audioEnd))
    return '已依 AI 選景配好鏡頭'
  }, [applyCameraPoints, store.image])

  // 換圖或載入專案：名畫資訊和待用的框都屬於舊的圖
  const forgetArtwork = useCallback((next: StoryArtwork | null = null) => {
    setArtwork(next)
    pendingLineBoxesRef.current = null
  }, [])

  const handleReorderPoints = useCallback((newPoints: CameraPoint[], newActiveIndex: number) => {
    store.reorderPoints(newPoints, newActiveIndex)
    triggerRedraw()
  }, [store, triggerRedraw])

  // ---------- Fullscreen ----------
  const requestFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      document.exitFullscreen()
    } else {
      document.documentElement.requestFullscreen()
    }
  }, [])

  const openImmersiveMode = useCallback(() => {
    if (!store.image || store.isRendering) return
    previewCancelRef.current = true
    store.setIsPreviewing(false)
    if (editorMode === 'carousel') carousel.setTab('camera')
    else store.setActiveTab('camera')
    setIsImmersiveMode(true)
    triggerRedraw()
  }, [store, triggerRedraw, editorMode, carousel.setTab])

  const switchEditorMode = useCallback((mode: EditorMode) => {
    if (mode === editorMode) return
    previewCancelRef.current = true
    store.setIsPreviewing(false)
    stopNarrationAudio(narrationSourcesRef)
    setIsMosaicPaintMode(false)
    setActiveCaptionIndex(0)
    setEditorMode(mode)
    triggerRedraw()
  }, [editorMode, store, triggerRedraw])

  const closeImmersiveMode = useCallback(() => {
    setIsImmersiveLeaving(true)
    setTimeout(() => {
      setIsImmersiveMode(false)
      setIsImmersiveLeaving(false)
      setSnapGuide({ x: false, y: false })
      triggerRedraw()
    }, 210)
  }, [triggerRedraw])

  useEffect(() => {
    if (!isImmersiveMode) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeImmersiveMode()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isImmersiveMode, closeImmersiveMode])

  // ---------- Global Space = play / pause ----------
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== ' ') return
      const tag = (event.target as HTMLElement).tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if ((event.target as HTMLElement).isContentEditable) return
      event.preventDefault()
      if (store.isRendering) return
      if (store.isPreviewing) {
        previewCancelRef.current = true
        store.setIsPreviewing(false)
      } else {
        previewPath()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [store, previewPath])

  // ---------- Render ----------
  const activePoint = store.points[store.activeIndex] || null
  const isDisabled = store.isRendering
  const activeSubtitleCue = store.showNarrationInOutput ? subtitleCues.find(cue => cue.id === activeSubtitleId) ?? null : null
  const currentSubtitleCue = activeSubtitleCue ?? (store.showNarrationInOutput ? getActiveSubtitleCue(subtitleCues, currentTimeRef.current) : null)
  // 編輯器看到的 Scene 與輸出略有不同，差異全部表達成資料：
  //  · 顯示「目前選取」的字幕，而不是時間軸上那一則 → 用一則涵蓋全時段的 cue
  //  · 塗馬賽克時即使輸出關閉也要看得見
  const editorScene = useMemo<Scene>(() => ({
    ...scene,
    cues: currentSubtitleCue
      ? [{ ...currentSubtitleCue, startTime: 0, duration: Number.MAX_SAFE_INTEGER }]
      : [],
    mosaic: (showMosaicInOutput || isMosaicPaintMode) ? mosaicStrokes : [],
  }), [scene, currentSubtitleCue, showMosaicInOutput, isMosaicPaintMode, mosaicStrokes])

  const updateActiveSubtitleStyle = (pos: { x: number; y: number }) => {
    if (!currentSubtitleCue) return
    setSubtitleCues(cues => cues.map(cue =>
      cue.id === currentSubtitleCue.id
        ? { ...cue, style: { ...cue.style, subtitlePosition: pos } }
        : cue
    ))
  }

  const canvasEditorProps = {
    scene: editorScene,
    image: store.image,
    points: store.points,
    activeIndex: store.activeIndex,
    activeTab: store.activeTab,
    backgroundSettings: store.backgroundSettings,
    safeAreaVisibility: store.safeAreaVisibility,
    showAllPoints: store.showAllPoints,
    onlyActiveBox: store.onlyActiveBox,
    showCaptionBox: store.showCaptionBox,
    showGuidesInPreview: store.showGuidesInPreview,
    showCameraCaptionsInOutput: store.showCameraCaptionsInOutput,
    isRendering: store.isRendering,
    isPreviewing: store.isPreviewing,
    onPointAdd: handlePointAdd,
    onPointMove: handlePointMove,
    onPointResize: handlePointResize,
    onPointSelect: selectPointAndSyncTimeline,
    onCaptionMove: handleCaptionMove,
    onCaptionFontResize: handleCaptionFontResize,
    onCaptionBoxWidth: handleCaptionBoxWidth,
    onCaptionBoxHeight: handleCaptionBoxHeight,
    onDragEnd: triggerRedraw,
    onPointDelete: (i: number) => { store.removePoint(i, store.points, store.activeIndex); triggerRedraw() },
    onEnterCaption: () => { store.setActiveTab('caption'); triggerRedraw() },
    onBackToCamera: () => { store.setActiveTab('camera'); triggerRedraw() },
    activeCaptionIndex,
    onCaptionSelect: setActiveCaptionIndex,
    snapGuide,
    setSnapGuide,
    dragStateRef,
    currentTimeRef,
    forceRedraw,
    narrationText: getSubtitleRenderText(currentSubtitleCue) || undefined,
    subtitleStyle: currentSubtitleCue?.style,
    onSubtitlePositionChange: updateActiveSubtitleStyle,
    imageOverlays,
    overlaysLocked,
    onOverlayChange: handleOverlayChange,
    mosaicStrokes,
    showMosaic: showMosaicInOutput || isMosaicPaintMode,
    isMosaicPaintMode,
    onMosaicStrokeChange: handleMosaicStrokeChange,
  } as React.ComponentPropsWithoutRef<typeof CanvasEditor>

  // ---------- 輪播模式 ----------
  // 同一個 Scene 換成投影片：沒有旁白、疊加圖與時間軸，只剩取景、字幕、背景與馬賽克
  const carouselScene = useMemo<Scene>(() => ({
    ...scene,
    background: carousel.background,
    points: carousel.slides,
    cues: [],
    overlays: [],
    showCameraCaptions: true,
    audioEnd: 0,
    credit: carousel.credit,
  }), [scene, carousel.slides, carousel.background, carousel.credit])

  // 封面／封底沒有取景，選到它們時畫布一律顯示成品預覽（字幕投影），文字可直接拖曳
  const isCardActive = !!carousel.slides[carousel.activeIndex]?.card

  const carouselEditorScene = useMemo<Scene>(() => ({
    ...carouselScene,
    mosaic: (showMosaicInOutput || isMosaicPaintMode) ? mosaicStrokes : [],
  }), [carouselScene, showMosaicInOutput, isMosaicPaintMode, mosaicStrokes])

  const carouselEditorProps = {
    scene: carouselEditorScene,
    outputSize: CAROUSEL_OUTPUT,
    outputLabel: '4:5',
    image: store.image,
    points: carousel.slides,
    activeIndex: carousel.activeIndex,
    activeTab: isCardActive ? 'caption' : carousel.tab,
    backgroundSettings: carousel.background,
    safeAreaVisibility: { ig: false, shorts: false, tiktok: false },
    showAllPoints: store.showAllPoints,
    onlyActiveBox: store.onlyActiveBox,
    showCaptionBox: store.showCaptionBox,
    showGuidesInPreview: store.showGuidesInPreview,
    showCameraCaptionsInOutput: true,
    isRendering: store.isRendering,
    isPreviewing: false,
    onPointAdd: (x: number, y: number) => { carousel.add(x, y, store.lastCaptionStyle); triggerRedraw() },
    onPointMove: (i: number, x: number, y: number) => { carousel.onPointMove(i, x, y); triggerRedraw() },
    onPointResize: (i: number, zoom: number) => { carousel.onPointResize(i, zoom); triggerRedraw() },
    onPointSelect: (i: number) => { carousel.setActiveIndex(i); triggerRedraw() },
    onCaptionMove: (i: number, ci: number, x: number, y: number) => { carousel.onCaptionMove(i, ci, x, y); triggerRedraw() },
    onCaptionFontResize: (i: number, ci: number, scale: number) => { carousel.onCaptionFontResize(i, ci, scale); triggerRedraw() },
    onCaptionBoxWidth: (i: number, ci: number, v: number) => { carousel.onCaptionBoxWidth(i, ci, v); triggerRedraw() },
    onCaptionBoxHeight: (i: number, ci: number, v: number) => { carousel.onCaptionBoxHeight(i, ci, v); triggerRedraw() },
    onDragEnd: triggerRedraw,
    onPointDelete: (i: number) => { carousel.remove(i); triggerRedraw() },
    onEnterCaption: () => { carousel.setTab('caption'); triggerRedraw() },
    onBackToCamera: () => { carousel.setTab('camera'); triggerRedraw() },
    activeCaptionIndex,
    onCaptionSelect: setActiveCaptionIndex,
    snapGuide,
    setSnapGuide,
    dragStateRef,
    currentTimeRef,
    forceRedraw,
    mosaicStrokes,
    showMosaic: showMosaicInOutput || isMosaicPaintMode,
    isMosaicPaintMode,
    onMosaicStrokeChange: handleMosaicStrokeChange,
  } as React.ComponentPropsWithoutRef<typeof CanvasEditor>

  const isCarousel = editorMode === 'carousel'
  const activeEditorProps = isCarousel ? carouselEditorProps : canvasEditorProps

  return (
    <div className="flex flex-col h-screen overflow-hidden bg-background text-foreground">
      <AppToolbar
        isDisabled={isDisabled}
        loadingPainting={loadingPainting}
        isRendering={store.isRendering}
        renderProgress={renderProgress}
        hasImage={!!store.image}
        hasPoints={!isCarousel && !!store.points.length}
        scene={isCarousel ? carouselScene : scene}
        projectName={store.projectName}
        activeTab={isCarousel ? carousel.tab : store.activeTab}
        onTabChange={tab => { if (isCarousel) carousel.setTab(tab); else store.setActiveTab(tab); triggerRedraw() }}
        editorMode={editorMode}
        onEditorModeChange={switchEditorMode}
        fileInputRef={fileInputRef as React.RefObject<HTMLInputElement>}
        loadProjectInputRef={loadProjectInputRef as React.RefObject<HTMLInputElement>}
        onProjectNameChange={name => store.setProjectName(normalizeProjectName(name))}
        onImageFile={file => { forgetArtwork(); store.loadImageFile(file, !store.image, store.imageUrl) }}
        onOverlayImageFile={handleOverlayImageFile}
        onLoadFile={file => { forgetArtwork(); void loadProject(file) }}
        onOpenMasterworkPicker={() => setIsMasterworkPickerOpen(true)}
        onOpenAiPanel={() => setIsAiPanelOpen(true)}
        onRenderVideo={renderVideo}
        onSave={saveProject}
        onClearPoints={() => store.clearPoints()}
        onRequestFullscreen={requestFullscreen}
        onUndo={undo}
        onRedo={redo}
        canUndo={canUndo}
        canRedo={canRedo}
      />

      <div className="flex flex-1 min-h-0 flex-col overflow-y-auto lg:overflow-hidden p-2 gap-2">
        <div className="flex flex-col lg:flex-row flex-1 lg:min-h-0 gap-2">
          {!isCarousel && <NarrationSidebar
            ref={narrationSidebarRef}
            onNarrationTimed={handleNarrationTimed}
            track={narrationTrack}
            onTrackChange={handleNarrationTrackChange}
            subtitleCues={subtitleCues}
            onSubtitleCuesChange={setSubtitleCues}
            activeSubtitleId={activeSubtitleId}
            onActiveSubtitleIdChange={selectSubtitleAndSyncTimeline}
            inputText={narrationInputText}
            onInputTextChange={setNarrationInputText}
            image={store.image}
            onApplyAiStory={handleNarrationAiStoryApply}
            onApplyAiCamera={handleNarrationAiCameraApply}
            onApplyStyleToCameraCaption={handleApplySubtitleStyleToCameraCaption}
            collapsed={isNarrationCollapsed}
            onToggleCollapse={() => setIsNarrationCollapsed(v => !v)}
          />}
          {/* 輪播模式左欄空著：AI 解析筆記放這裡，右側欄照樣可以改字幕 */}
          {isCarousel && carousel.notesOpen && carousel.notes && (
            <CarouselNotesPanel notes={carousel.notes} onClose={() => carousel.setNotesOpen(false)} />
          )}
          {isCarousel && carousel.textChatOpen && (
            <CarouselTextChatPanel carousel={carousel} hidden={carousel.notesOpen && !!carousel.notes} onChanged={triggerRedraw} />
          )}
          {isCarousel && carousel.pasteOpen && (
            <CarouselPastePanel carousel={carousel} lastCaptionStyle={store.lastCaptionStyle} hidden={carousel.notesOpen && !!carousel.notes} onChanged={triggerRedraw} />
          )}
          <CanvasSection
            isDisabled={isDisabled}
            hasImage={!!store.image}
            activeTab={isCarousel ? (isCardActive ? 'caption' : carousel.tab) : store.activeTab}
            onOpenImmersiveMode={openImmersiveMode}
            showAllPoints={store.showAllPoints}
            onlyActiveBox={store.onlyActiveBox}
            showCaptionBox={store.showCaptionBox}
            showGuidesInPreview={store.showGuidesInPreview}
            showNarrationInOutput={store.showNarrationInOutput}
            showCameraCaptionsInOutput={store.showCameraCaptionsInOutput}
            showMosaicInOutput={showMosaicInOutput}
            isMosaicPaintMode={isMosaicPaintMode}
            onToggle={(key, val) => {
              if (key === 'showAllPoints') store.setShowAllPoints(val)
              else if (key === 'onlyActiveBox') store.setOnlyActiveBox(val)
              else if (key === 'showCaptionBox') store.setShowCaptionBox(val)
              else if (key === 'showGuidesInPreview') store.setShowGuidesInPreview(val)
              else if (key === 'showNarrationInOutput') {
                store.setShowNarrationInOutput(val)
                if (!val) stopNarrationAudio(narrationSourcesRef)
              }
              else if (key === 'showCameraCaptionsInOutput') store.setShowCameraCaptionsInOutput(val)
              else if (key === 'showMosaicInOutput') setShowMosaicInOutput(val)
              triggerRedraw()
            }}
            onMosaicPaintModeChange={setIsMosaicPaintMode}
            hasMosaic={mosaicStrokes.length > 0}
            onClearMosaic={() => { setMosaicStrokes([]); triggerRedraw() }}
            safeAreaVisibility={store.safeAreaVisibility}
            onSafeAreaChange={(key, val) => { store.setSafeAreaVisibility({ ...store.safeAreaVisibility, [key]: val }); triggerRedraw() }}
            showPlatformPreview={!isCarousel}
            canvasEditorProps={activeEditorProps}
          />

          {isCarousel ? (
            <CarouselPanel
              carousel={carousel}
              scene={carouselScene}
              image={store.image}
              videoPoints={store.points}
              activeCaptionIndex={activeCaptionIndex}
              onSetActiveCaptionIndex={setActiveCaptionIndex}
              lastCaptionStyle={store.lastCaptionStyle}
              collapsed={isEditorSidebarCollapsed}
              onToggleCollapse={() => setIsEditorSidebarCollapsed(v => !v)}
              onChanged={triggerRedraw}
            />
          ) : (
          <EditorSidebar
            points={store.points}
            activeIndex={store.activeIndex}
            activeTab={store.activeTab}
            activePoint={activePoint}
            activeCaptionIndex={activeCaptionIndex}
            scene={scene}
            backgroundSettings={store.backgroundSettings}
            collapsed={isEditorSidebarCollapsed}
            onToggleCollapse={() => setIsEditorSidebarCollapsed(v => !v)}
            handlers={{
              onSelect: selectPointAndSyncTimeline,
              onRemovePoint: i => { store.removePoint(i, store.points, store.activeIndex); triggerRedraw() },
              onUpdateField: handleUpdatePointField,
              onAddStart: () => { store.addFullFramePoint('start', store.points, store.lastCaptionStyle, store.lastCameraSettings); triggerRedraw() },
              onAddEnd: () => { store.addFullFramePoint('end', store.points, store.lastCaptionStyle, store.lastCameraSettings); triggerRedraw() },
              onInsertAfter: handleInsertAfter,
              onDuplicate: handleDuplicatePoint,
              onReorder: handleReorderPoints,
              onOpenCaption: i => { selectPointAndSyncTimeline(i); store.setActiveTab('caption'); triggerRedraw() },
              onApplyCaptionAsGlobal: () => {
                const pt = store.points[store.activeIndex]
                if (!pt) return
                const { text: _t, subtitle: _s, x: _x, y: _y, ...style } = pt.caption
                // 套用樣式到所有現有鏡頭（保留各自的文字與位置）
                const updated = store.points.map(p => ({
                  ...p,
                  caption: { ...p.caption, ...style },
                  extraCaptions: p.extraCaptions?.map(ec => ({ ...ec, ...style })),
                }))
                store.setPoints(updated)
                // 同步設為未來新增鏡頭的預設樣式
                store.setLastCaptionStyle(style)
                triggerRedraw()
              },
              onSetActiveCaptionIndex: setActiveCaptionIndex,
              onAddCaption: handleAddCaption,
              onDeleteCaption: handleDeleteCaption,
              onUpdateCaption: handleUpdateCaption,
              onUpdateHold: handleUpdateHold,
              onCenterCaption: () => {
                if (store.activeIndex >= 0) {
                  if (activeCaptionIndex === 0) {
                    const next = store.updateCaptionField(store.activeIndex, 'x', 0.5, store.points)
                    store.updateCaptionField(store.activeIndex, 'y', 0.82, next)
                  } else {
                    const extraIndex = activeCaptionIndex - 1
                    const next = store.updateExtraCaptionField(store.activeIndex, extraIndex, 'x', 0.5, store.points)
                    store.updateExtraCaptionField(store.activeIndex, extraIndex, 'y', 0.82, next)
                  }
                  triggerRedraw()
                }
              },
              onTabChange: tab => { store.setActiveTab(tab); triggerRedraw() },
              onBackgroundChange: s => { store.setBackgroundSettings(s); triggerRedraw() },
            }}
          />
          )}
        </div>

        {!isCarousel && <div className="flex-shrink-0 rounded-2xl border border-border bg-card p-3">
          <TimelinePanel
            ref={timelinePanelRef}
            points={store.points}
            currentTime={currentTime}
            totalDuration={totalDuration}
            isPreviewing={store.isPreviewing}
            isDisabled={isDisabled || !store.image}
            expanded={isTimelineExpanded}
            onToggleExpanded={() => setIsTimelineExpanded(v => !v)}
            onTimeChange={t => {
              store.setIsPreviewing(false)
              drawTimelineTime(t, store.showGuidesInPreview)
              timelinePanelRef.current?.setTimeCursor(t)
              setCurrentTime(t)
              currentTimeRef.current = t
              triggerRedraw()
            }}
            onHoldDurationChange={(index, duration) => {
              store.updatePointField(index, 'holdDuration', duration, store.points)
              triggerRedraw()
            }}
            onMoveDurationChange={(index, duration) => {
              store.updatePointField(index, 'moveDuration', duration, store.points)
              triggerRedraw()
            }}
            onPlay={previewPath}
            onPause={() => { previewCancelRef.current = true; store.setIsPreviewing(false); stopNarrationAudio(narrationSourcesRef) }}
            onPointSelect={selectPointAndSyncTimeline}
            narrationTrack={narrationTrack}
            onNarrationTrackChange={handleNarrationTrackChange}
            subtitleCues={subtitleCues}
            onSubtitleCuesChange={setSubtitleCues}
            onSubtitleSelect={selectSubtitleAndSyncTimeline}
            imageOverlays={imageOverlays}
            onImageOverlaysChange={handleImageOverlaysChange}
            overlaysLocked={overlaysLocked}
            onToggleOverlaysLocked={() => setOverlaysLocked(v => !v)}
          />
        </div>}
      </div>

      {isAiPanelOpen && (
        <AiGeneratePanel
          image={store.image}
          artwork={artwork}
          narration={narrationSidebarRef}
          onNarration={handleAiNarration}
          onClose={() => setIsAiPanelOpen(false)}
        />
      )}

      <MasterworkPickerModal
        open={isMasterworkPickerOpen}
        onClose={() => setIsMasterworkPickerOpen(false)}
        onSelectImage={art => {
          forgetArtwork({ title: art.title, artist: art.artist, year: art.year, location: art.location })
          void loadImageFromUrl(art.imageUrl, art.title)
        }}
      />

      {isImmersiveMode && (
        <ImmersiveOverlay
          isLeaving={isImmersiveLeaving}
          onClose={closeImmersiveMode}
          canvasEditorProps={activeEditorProps}
        />
      )}

      {/* 自動暫存還原 Modal */}
      {showRestoreModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="bg-card border border-border rounded-xl p-6 w-80 shadow-2xl flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <h2 className="text-base font-semibold">發現未完成的工作</h2>
              <p className="text-sm text-muted-foreground">
                找到上次未完成的專案「{String(pendingRestore?.name ?? '未命名')}」，要繼續編輯嗎？
              </p>
              {Boolean(pendingRestore?.savedAt) && (
                <p className="text-xs text-muted-foreground">
                  暫存於 {new Date(String(pendingRestore!.savedAt)).toLocaleString('zh-TW')}
                </p>
              )}
            </div>
            <div className="flex gap-2 justify-end">
              <Button variant="outline" size="sm" onClick={handleDiscardAutosave}>重新開始</Button>
              <Button size="sm" onClick={handleRestoreAutosave}>繼續編輯</Button>
            </div>
          </div>
        </div>
      )}

    </div>
  )
}

export default function App() {
  return (
    <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false} storageKey="artful-theme">
      <AppInner />
    </ThemeProvider>
  )
}
