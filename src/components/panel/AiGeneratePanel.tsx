import { useState, useEffect, type RefObject } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Select } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { ModelCombobox } from '@/components/ModelCombobox'
import {
  DEFAULT_SCRIPT_PROMPT, StoryExtrasView, generateStory,
  type StoryArtwork, type StoryExtras, type StoryResult,
} from '@/components/panel/NarrationAIPanel'
import type { NarrationAudioResult, NarrationSidebarHandle } from '@/components/panel/NarrationSidebar'
import { buildDraftSubtitleCues, parseNarrationInput } from '@/lib/narration'
import { VIDEO_MAX_SECONDS, clamp } from '@/lib/utils'
import type { ImageBox, SubtitleCue } from '@/types'
import { Sparkles, X, Eye, EyeOff, AlertCircle, CheckCircle2, Loader2, FileText, RotateCcw, Upload, Copy } from 'lucide-react'

const LS_KEY_KEY        = 'openrouter_api_key'
const LS_KEY_MODEL      = 'openrouter_model'
const LS_KEY_MODEL_NAME = 'openrouter_model_name'
// v4：研究提示詞多了每句的取景框；舊 key 存的自訂 Prompt 沒有框的寫法，沿用會讓一鍵影片配不出鏡頭
const LS_KEY_CUSTOM_PROMPT = 'openrouter_custom_prompt_v4'
const LS_KEY_SECONDS = 'one_click_video_seconds'
const LS_KEY_VOICE_SOURCE = 'one_click_video_voice_source'
const MIN_VIDEO_SECONDS = 15
const DEFAULT_VIDEO_SECONDS = 40
const clampSeconds = (v: number) => clamp(Math.round(v), MIN_VIDEO_SECONDS, VIDEO_MAX_SECONDS)

type VoiceSource = 'tts' | 'upload'
const VOICE_SOURCE_OPTS: { value: VoiceSource; label: string }[] = [
  { value: 'tts', label: 'HeadTTS 自動配音' },
  { value: 'upload', label: '自己上傳語音' },
]

const VISUAL_DESC_OPTS: { value: string; label: string }[] = [
  { value: '人物肖像為主，面部表情、眼神與手勢細節突出，背景簡潔', label: '人物肖像' },
  { value: '宗教場景，天使、聖人、神聖光芒，充滿符號與神學象徵', label: '宗教神聖' },
  { value: '明暗對比強烈，強光從單一方向打入，背景深暗，卡拉瓦喬式戲劇性光影', label: '戲劇光影' },
  { value: '多人群像構圖，歷史或神話場景，人物動態豐富，空間層次感強', label: '歷史群像' },
  { value: '室內場景，日常生活細節豐富，物件象徵意涵濃厚', label: '室內日常' },
  { value: '自然風景為主，天空、光線與大氣效果細膩，人物為輔或缺席', label: '自然風景' },
  { value: '神話傳說場景，神祇、怪物或傳說人物，充滿寓意與象徵', label: '神話傳說' },
  { value: '戰爭、衝突或英雄場景，動態張力強，情緒激烈', label: '戰爭衝突' },
  { value: '__custom__', label: '自訂描述…' },
]

const THEME_OPTS = [
  '信仰與神聖', '背叛與謊言', '孤獨與疏離', '犧牲與痛苦',
  '愛與渴望', '死亡與命運', '榮耀與尊嚴', '母愛與守護',
  '恐懼與創傷', '救贖與希望', '權力與控制', '自由與束縛',
]

interface AiGeneratePanelProps {
  image: HTMLImageElement | null
  /** 名畫庫選的畫作資訊，預填表單 */
  artwork: StoryArtwork | null
  /** 旁白欄：一鍵影片用它產生語音或對齊上傳的錄音（和旁白欄按鈕同一套流程） */
  narration: RefObject<NarrationSidebarHandle | null>
  // 旁白先套用（含時間軸草稿字幕），每句的框等語音完成才換成鏡頭；語音失敗時研究好的旁白也不會丟
  onNarration: (narrationText: string, cues: SubtitleCue[], lineBoxes: ImageBox[]) => void
  onClose: () => void
}

type Status = 'idle' | 'loading' | 'success' | 'error'

// ── Main Panel ────────────────────────────────────────────────────────────────────────────
export default function AiGeneratePanel({ image, artwork, narration, onNarration, onClose }: AiGeneratePanelProps) {
  const [apiKey, setApiKey]       = useState(() => localStorage.getItem(LS_KEY_KEY)       ?? '')
  const [model, setModel]         = useState(() => localStorage.getItem(LS_KEY_MODEL)     ?? '')
  const [modelName, setModelName] = useState(() => localStorage.getItem(LS_KEY_MODEL_NAME) ?? '')
  const [customPrompt, setCustomPrompt] = useState(() => localStorage.getItem(LS_KEY_CUSTOM_PROMPT) ?? DEFAULT_SCRIPT_PROMPT)
  const [showKey, setShowKey]     = useState(false)
  const [status, setStatus]       = useState<Status>('idle')
  const [errorMsg, setErrorMsg]   = useState('')
  const [loadingText, setLoadingText] = useState('')
  const [extras, setExtras]       = useState<StoryExtras | null>(null)
  const [isLeaving, setIsLeaving] = useState(false)
  const [showPrompt, setShowPrompt] = useState(false)
  const [unknownPainting, setUnknownPainting] = useState(false)
  const [seconds, setSeconds] = useState(() => clampSeconds(Number(localStorage.getItem(LS_KEY_SECONDS)) || DEFAULT_VIDEO_SECONDS))
  const [voiceSource, setVoiceSource] = useState<VoiceSource>(() => localStorage.getItem(LS_KEY_VOICE_SOURCE) === 'upload' ? 'upload' : 'tts')
  // 這次產生的旁白稿：上傳的錄音要照這份對齊
  const [storyText, setStoryText] = useState('')
  const [notice, setNotice]       = useState('')
  const [copied, setCopied]       = useState(false)
  // 畫作資訊（名畫庫選的會自動帶入）
  const [paintTitle, setPaintTitle]             = useState(artwork?.title ?? '')
  const [paintYear, setPaintYear]               = useState(artwork?.year ?? '')
  const [paintArtist, setPaintArtist]           = useState(artwork?.artist ?? '')
  const [paintCollection, setPaintCollection]   = useState(artwork?.location ?? '')
  const [paintVisualSel, setPaintVisualSel]     = useState('')
  const [paintVisualCustom, setPaintVisualCustom] = useState('')
  const [paintTheme, setPaintTheme]             = useState('')

  useEffect(() => { if (apiKey)    localStorage.setItem(LS_KEY_KEY,        apiKey)    }, [apiKey])
  useEffect(() => { if (model)     localStorage.setItem(LS_KEY_MODEL,      model)     }, [model])
  useEffect(() => { if (modelName) localStorage.setItem(LS_KEY_MODEL_NAME, modelName) }, [modelName])
  useEffect(() => { localStorage.setItem(LS_KEY_SECONDS, String(clampSeconds(seconds))) }, [seconds])
  useEffect(() => { localStorage.setItem(LS_KEY_VOICE_SOURCE, voiceSource) }, [voiceSource])

  function handleClose() {
    setIsLeaving(true)
    setTimeout(onClose, 200)
  }

  async function handleGenerate() {
    if (!apiKey.trim()) { setErrorMsg('請先輸入 OpenRouter API Key'); setStatus('error'); return }
    if (!model)         { setErrorMsg('請先選擇 AI 模型');              setStatus('error'); return }
    if (!image)         { setErrorMsg('請先上傳圖片');                   setStatus('error'); return }
    // 語音要靠旁白欄產生；輪播模式沒有旁白欄，先擋下來，免得白花一次聯網研究
    if (!narration.current) { setErrorMsg('一鍵產生影片要在影片模式使用，請先切回影片模式'); setStatus('error'); return }
    const target = clampSeconds(seconds)
    setSeconds(target)
    setStatus('loading')
    setErrorMsg('')
    setNotice('')
    setStoryText('')
    setExtras(null)
    const info = unknownPainting ? { title: '', artist: '', year: '', location: '' } : {
      title: paintTitle,
      artist: paintArtist,
      year: paintYear,
      location: paintCollection,
      visualDescription: paintVisualSel === '__custom__' ? paintVisualCustom : paintVisualSel,
      theme: paintTheme,
    }
    let story: StoryResult
    try {
      setLoadingText('上網研究畫作、撰寫中英旁白並選景⋯（約 1–5 分鐘）')
      story = await generateStory({
        apiKey: apiKey.trim(), model, image, info,
        minSeconds: Math.round(target * 0.8), maxSeconds: target, basePrompt: customPrompt,
        maxEstimateSeconds: Math.min(target * 1.15, VIDEO_MAX_SECONDS),
      })
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : '未知錯誤')
      setStatus('error')
      return
    }
    onNarration(story.narrationInputText, buildDraftSubtitleCues(story.narrationInputText), story.lineBoxes)
    setStoryText(story.narrationInputText)
    setExtras(story.extras)
    // 上傳模式停在這裡等錄音；HeadTTS 直接接著配音
    if (voiceSource === 'upload') { setStatus('idle'); return }
    await runVoice('用 HeadTTS 產生語音⋯（第一次要下載語音模型）', handle => handle.speak(story.narrationInputText),
      msg => `旁白已填入左側旁白欄，但產生語音失敗：${msg}（可在旁白欄按「生成」重試，完成後一樣會自動配鏡頭）`)
  }

  // 語音完成時旁白欄會回報每句的真實時間，App 依 AI 選景配好鏡頭
  async function runVoice(text: string, task: (handle: NarrationSidebarHandle) => Promise<NarrationAudioResult>, failMessage: (msg: string) => string) {
    const handle = narration.current
    if (!handle) { setErrorMsg('找不到旁白欄，請先切回影片模式'); setStatus('error'); return }
    setStatus('loading')
    setErrorMsg('')
    setLoadingText(text)
    try {
      const result = await task(handle)
      const tooLong = result.duration > VIDEO_MAX_SECONDS
        ? `語音長 ${result.duration.toFixed(1)} 秒，超過 ${VIDEO_MAX_SECONDS} 秒上限：請刪減句子或加快語速後重新產生語音`
        : ''
      setNotice([result.notice, tooLong].filter(Boolean).join('\n'))
      setStatus('success')
    } catch (e) {
      setErrorMsg(failMessage(e instanceof Error ? e.message : '未知錯誤'))
      setStatus('error')
    }
  }

  function handleUpload(file: File) {
    void runVoice('對齊錄音與字幕⋯（第一次要下載對齊模型）', handle => handle.alignUpload(file, storyText),
      msg => `${msg}（可以重新上傳）`)
  }

  async function handleCopyScript() {
    try {
      await navigator.clipboard.writeText(parseNarrationInput(storyText).ttsText)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      setErrorMsg('無法複製，請到左側旁白欄手動複製英文行')
      setStatus('error')
    }
  }

  const awaitingUpload = !!storyText && voiceSource === 'upload' && status !== 'success'

  return (
    <div className={`fixed inset-0 z-[90] flex items-end sm:items-center justify-center
      ${isLeaving ? 'immersive-leave' : 'immersive-enter'}`}>
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/60" />

      {/* Panel */}
      <div className={`relative z-10 w-full max-w-lg mx-4 mb-4 sm:mb-0 rounded-2xl border border-border
        bg-card shadow-2xl
        ${isLeaving ? 'immersive-canvas-leave' : 'immersive-canvas-enter'}`}>

        {/* Header */}
        <div className="flex items-center gap-2 px-5 pt-5 pb-4 border-b border-border rounded-t-2xl bg-card">
          <Sparkles className="h-5 w-5 text-primary" />
          <h2 className="font-bold text-base flex-1">AI 一鍵產生影片</h2>
          <button onClick={() => setShowPrompt(v => !v)} title="查看目前 Prompt"
            className={`h-7 w-7 rounded-full flex items-center justify-center hover:bg-muted transition-colors ${showPrompt ? 'text-primary' : 'text-muted-foreground'}`}>
            <FileText className="h-4 w-4" />
          </button>
          <button onClick={handleClose}
            className="h-7 w-7 rounded-full flex items-center justify-center hover:bg-muted transition-colors">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="px-5 py-4 flex flex-col gap-4 rounded-b-2xl bg-card max-h-[78vh] overflow-y-auto">
          {/* Prompt preview */}
          {showPrompt && (
            <div className="rounded-xl border border-border bg-muted/40 overflow-hidden">
              <div className="flex items-center justify-between px-3 py-2 border-b border-border bg-muted/60">
                <span className="text-xs font-medium text-muted-foreground">Prompt 編輯器（含佔位符）</span>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => { setCustomPrompt(DEFAULT_SCRIPT_PROMPT); localStorage.removeItem(LS_KEY_CUSTOM_PROMPT) }}
                    title="重置為預設 Prompt"
                    className="h-5 w-5 flex items-center justify-center rounded hover:bg-muted transition-colors text-muted-foreground">
                    <RotateCcw className="h-3 w-3" />
                  </button>
                  <button onClick={() => setShowPrompt(false)}
                    className="h-5 w-5 flex items-center justify-center rounded hover:bg-muted transition-colors text-muted-foreground">
                    <X className="h-3 w-3" />
                  </button>
                </div>
              </div>
              <textarea
                value={customPrompt}
                onChange={e => { setCustomPrompt(e.target.value); localStorage.setItem(LS_KEY_CUSTOM_PROMPT, e.target.value) }}
                className="w-full text-[11px] leading-relaxed text-foreground/80 p-3 h-56 overflow-y-auto font-mono bg-transparent resize-none border-0 focus:outline-none"
                spellCheck={false}
              />
            </div>
          )}

          <p className="text-xs text-muted-foreground leading-relaxed">
            AI 會先上網研究畫作（聯網搜尋另計少量費用），寫出中英旁白並替每句選好要看的位置；接著用 HeadTTS 配音或上傳你的錄音，再依語音的真實時間配好鏡頭，停在預覽讓你確認。需要{' '}
            <a href="https://openrouter.ai/keys" target="_blank" rel="noopener noreferrer"
              className="text-primary underline underline-offset-2">OpenRouter API Key</a>。
          </p>

          <Separator />

          {/* API Key */}
          <div>
            <Label className="mb-1.5 block text-sm">OpenRouter API Key</Label>
            <div className="flex gap-2">
              <Input
                type={showKey ? 'text' : 'password'}
                placeholder="sk-or-v1-..."
                value={apiKey}
                onChange={e => setApiKey(e.target.value)}
                className="flex-1 font-mono text-xs h-9"
                autoComplete="off"
              />
              <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0"
                onClick={() => setShowKey(v => !v)} type="button">
                {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              Key 僅存於本機 localStorage，只傳給 OpenRouter API。
            </p>
          </div>

          {/* Model combobox */}
          <div>
            <Label className="mb-1.5 block text-sm">AI 模型</Label>
            <ModelCombobox
              apiKey={apiKey}
              selectedId={model}
              selectedName={modelName}
              onSelect={(id, name) => { setModel(id); setModelName(name) }}
            />
            <p className="text-xs text-muted-foreground mt-1">
              點擊後自動載入全部視覺模型，輸入關鍵字即時篩選。定價為輸入 token 費用。
            </p>
          </div>

          <Separator />

          {/* 畫作資訊 */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium">畫作資訊 <span className="text-xs text-muted-foreground font-normal">（提供越完整，AI 分析越精準）</span></p>
              <label className="flex items-center gap-1.5 cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={unknownPainting}
                  onChange={e => setUnknownPainting(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-input accent-primary cursor-pointer"
                />
                <span className="text-xs text-muted-foreground whitespace-nowrap">不知道，讓 AI 自行辨識</span>
              </label>
            </div>
            {!unknownPainting && (<>
              <div className="flex gap-2">
                <div className="flex-1 min-w-0">
                  <Label className="mb-1 block text-xs text-muted-foreground">畫作標題</Label>
                  <Input value={paintTitle} onChange={e => setPaintTitle(e.target.value)} placeholder="例：蒙娜麗莎" className="h-8 text-sm" />
                </div>
                <div className="w-20 shrink-0">
                  <Label className="mb-1 block text-xs text-muted-foreground">年份</Label>
                  <Input value={paintYear} onChange={e => setPaintYear(e.target.value)} placeholder="1503" className="h-8 text-sm" />
                </div>
              </div>
              <div className="flex gap-2">
                <div className="flex-1 min-w-0">
                  <Label className="mb-1 block text-xs text-muted-foreground">藝術家</Label>
                  <Input value={paintArtist} onChange={e => setPaintArtist(e.target.value)} placeholder="例：達文西" className="h-8 text-sm" />
                </div>
                <div className="flex-1 min-w-0">
                  <Label className="mb-1 block text-xs text-muted-foreground">收藏地點</Label>
                  <Input value={paintCollection} onChange={e => setPaintCollection(e.target.value)} placeholder="例：羅浮宮" className="h-8 text-sm" />
                </div>
              </div>
              <div>
                <Label className="mb-1 block text-xs text-muted-foreground">視覺描述風格</Label>
                <Select value={paintVisualSel} onChange={e => setPaintVisualSel(e.target.value)}>
                  <option value="">請選擇描述風格…</option>
                  {VISUAL_DESC_OPTS.map(o => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </Select>
                {paintVisualSel === '__custom__' && (
                  <Textarea
                    value={paintVisualCustom}
                    onChange={e => setPaintVisualCustom(e.target.value)}
                    placeholder="請描述畫作中的人物、場景、光線、手勢、表情、背景等細節…"
                    className="mt-2 text-sm"
                  />
                )}
              </div>
              <div>
                <Label className="mb-1 block text-xs text-muted-foreground">強調主題</Label>
                <Select value={paintTheme} onChange={e => setPaintTheme(e.target.value)}>
                  <option value="">請選擇主題…</option>
                  {THEME_OPTS.map(t => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </Select>
              </div>
            </>)}
          </div>

          <Separator />

          {/* 影片長度與語音來源 */}
          <div className="flex flex-col gap-3">
            <div>
              <Label className="mb-1.5 block text-sm">影片長度（秒）</Label>
              <div className="flex items-center gap-2">
                <Input
                  type="number"
                  min={MIN_VIDEO_SECONDS}
                  max={VIDEO_MAX_SECONDS}
                  step={5}
                  value={seconds}
                  onChange={e => setSeconds(Number(e.target.value) || 0)}
                  onBlur={() => setSeconds(v => clampSeconds(v || DEFAULT_VIDEO_SECONDS))}
                  disabled={status === 'loading'}
                  className="h-8 w-24 text-sm"
                />
                <span className="text-xs text-muted-foreground">{MIN_VIDEO_SECONDS}–{VIDEO_MAX_SECONDS} 秒，實際長度以語音為準</span>
              </div>
            </div>
            <div>
              <Label className="mb-1.5 block text-sm">語音</Label>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {VOICE_SOURCE_OPTS.map(o => (
                  <label key={o.value} className="flex items-center gap-1.5 cursor-pointer text-sm">
                    <input
                      type="radio"
                      name="one-click-voice-source"
                      checked={voiceSource === o.value}
                      onChange={() => setVoiceSource(o.value)}
                      disabled={status === 'loading'}
                      className="h-3.5 w-3.5 accent-primary cursor-pointer"
                    />
                    {o.label}
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                {voiceSource === 'tts'
                  ? 'HeadTTS 沿用左側旁白欄的聲音、語速與停頓設定。'
                  : '旁白寫好後照英文行錄音再上傳，會自動對齊字幕並配鏡頭。'}
              </p>
            </div>
          </div>

          {/* 上傳模式：旁白寫好了，等錄音 */}
          {awaitingUpload && (
            <div className="rounded-xl border border-primary/30 bg-primary/5 p-3 flex flex-col gap-2 text-xs leading-relaxed">
              <p className="text-sm font-medium">旁白已填入左側旁白欄，請錄音後上傳</p>
              <p className="text-muted-foreground">
                只唸英文行，中文行只當字幕。也可以先關掉這個視窗，之後在左側旁白欄上傳，一樣會自動配鏡頭；重新整理頁面後就要改用「AI 配鏡頭」。
              </p>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" className="h-8 text-xs" onClick={handleCopyScript} disabled={status === 'loading'}>
                  <Copy className="h-3.5 w-3.5" />{copied ? '已複製' : '複製英文稿'}
                </Button>
                <label className={`flex-1 h-8 px-2 text-xs flex items-center justify-center gap-1.5 rounded-md bg-primary text-primary-foreground font-medium ${status === 'loading' ? 'opacity-60 pointer-events-none' : 'cursor-pointer hover:opacity-90'}`}>
                  {status === 'loading'
                    ? <><Loader2 className="h-3.5 w-3.5 animate-spin" />{loadingText}</>
                    : <><Upload className="h-3.5 w-3.5" />上傳語音（mp3／wav／m4a）</>}
                  <input
                    type="file"
                    accept="audio/*"
                    className="hidden"
                    onChange={e => {
                      const file = e.target.files?.[0]
                      e.target.value = ''
                      if (file) handleUpload(file)
                    }}
                  />
                </label>
              </div>
            </div>
          )}

          {/* Status messages */}
          {status === 'error' && (
            <div className="flex items-start gap-2 rounded-lg bg-destructive/10 border border-destructive/20 p-3 text-destructive text-xs">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}
          {status === 'success' && (
            <div className="flex items-start gap-2 rounded-lg bg-green-500/10 border border-green-500/20 p-3 text-green-600 dark:text-green-400 text-xs">
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
              <div className="flex flex-col gap-1">
                <span>完成：旁白與字幕已配上語音。按播放預覽，滿意再從工具列匯出。</span>
                {notice && <span className="whitespace-pre-line text-foreground/70">{notice}</span>}
              </div>
            </div>
          )}

          {/* 備用 hook／結尾／參考來源：成功後留在面板上，不自動關閉 */}
          {extras && <StoryExtrasView extras={extras} />}

          {/* Generate button */}
          {status === 'success' ? (
            <Button className="w-full h-10 text-sm font-semibold" onClick={handleClose}>完成</Button>
          ) : !awaitingUpload && (
            <Button className="w-full h-10 text-sm font-semibold"
              onClick={handleGenerate}
              disabled={status === 'loading' || !image}>
              {status === 'loading' ? (
                <><Loader2 className="h-4 w-4 animate-spin" />{loadingText}</>
              ) : (
                <><Sparkles className="h-4 w-4" />{image ? '一鍵產生影片' : '請先上傳圖片'}</>
              )}
            </Button>
          )}

          {!image && (
            <p className="text-xs text-muted-foreground text-center -mt-2">上傳圖片後即可使用 AI 功能</p>
          )}
        </div>
      </div>
    </div>
  )
}

