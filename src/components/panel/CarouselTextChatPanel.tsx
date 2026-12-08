import { useEffect, useState } from 'react'
import { AlertCircle, Check, Loader2, MessageSquareText, Send, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { ModelCombobox } from '@/components/ModelCombobox'
import { reviseCarouselText, type CarouselTextChange, type CarouselTextSlide } from '@/components/panel/NarrationAIPanel'
import type { CarouselSlides } from '@/hooks/useCarouselSlides'

const LS_KEY_KEY = 'openrouter_api_key'
// 改字用的模型和「AI 解析」分開記：解析要看圖的模型，改字可以用便宜的純文字模型；沒選過就先用解析的模型
const LS_EDIT_MODEL = 'carousel_edit_model'
const LS_EDIT_MODEL_NAME = 'carousel_edit_model_name'

/** 建議記下產生時的原文：投影片之後被改字、刪除或換位置，就作廢，不會套到別張 */
type PendingChange = CarouselTextChange & { from: string }
const textKey = (s: { en: string; zh: string }) => `${s.en}\n${s.zh}`

interface CarouselTextChatPanelProps {
  carousel: CarouselSlides
  /** 筆記打開時暫時藏起來，對話與建議都保留 */
  hidden: boolean
  onChanged: () => void
}

/** 輪播文字總覽（左欄）：列出每張的中英文字，跟 AI 對話修改，先預覽再套用 */
export function CarouselTextChatPanel({ carousel, hidden, onChanged }: CarouselTextChatPanelProps) {
  const [apiKey, setApiKey] = useState(() => localStorage.getItem(LS_KEY_KEY) ?? '')
  const [needKey] = useState(() => !localStorage.getItem(LS_KEY_KEY))
  const [model, setModel] = useState(() => localStorage.getItem(LS_EDIT_MODEL) || localStorage.getItem('openrouter_model') || '')
  const [modelName, setModelName] = useState(() => localStorage.getItem(LS_EDIT_MODEL_NAME) || localStorage.getItem('openrouter_model_name') || '')
  const [history, setHistory] = useState<Array<{ role: 'user' | 'ai'; text: string }>>([])
  const [input, setInput] = useState('')
  const [pending, setPending] = useState<Map<number, PendingChange>>(new Map())
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => { if (apiKey) localStorage.setItem(LS_KEY_KEY, apiKey) }, [apiKey])

  // 封面／封底的字是標題、畫家等，不套一行英文＋一行中文的規則，所以不列入
  const slides: CarouselTextSlide[] = carousel.slides.flatMap((s, index) => s.card ? [] : [{
    id: index,
    label: `輪播 ${index - carousel.firstSlide + 1}`,
    en: s.caption?.text || '',
    zh: s.caption?.subtitle || '',
  }])
  const live = new Map([...pending].filter(([id, c]) => {
    const slide = slides.find(s => s.id === id)
    return slide && textKey(slide) === c.from
  }))
  // 預覽中的版本：後續的修改疊在還沒套用的建議上
  const current = slides.map(s => ({ ...s, ...live.get(s.id) }))

  async function send() {
    const instruction = input.trim()
    if (!instruction || loading) return
    if (!apiKey.trim()) { setError('請先輸入 OpenRouter API Key'); return }
    if (!model) { setError('請先選擇 AI 模型'); return }
    setLoading(true)
    setError('')
    try {
      const result = await reviseCarouselText({ apiKey: apiKey.trim(), model, slides: current, notes: carousel.notes, history, instruction })
      const next = new Map(live)
      for (const change of result.changes) {
        const original = slides.find(s => s.id === change.id)
        if (!original) continue
        // 改回原文就不算修改
        if (textKey(original) === textKey(change)) next.delete(change.id)
        else next.set(change.id, { ...change, from: textKey(original) })
      }
      setPending(next)
      setHistory([...history,
        { role: 'user', text: instruction },
        { role: 'ai', text: result.reply || (result.changes.length ? `改了 ${result.changes.length} 張。` : '這次沒有修改。') },
      ])
      setInput('')
    } catch (e) {
      setError(e instanceof Error ? e.message : '未知錯誤')
    } finally {
      setLoading(false)
    }
  }

  function apply() {
    live.forEach(c => {
      carousel.updateCaption(c.id, 0, 'text', c.en)
      carousel.updateCaption(c.id, 0, 'subtitle', c.zh)
    })
    setPending(new Map())
    onChanged()
  }

  return (
    <aside className={`${hidden ? 'hidden' : 'flex'} w-full lg:w-80 flex-shrink-0 rounded-2xl border border-border bg-card flex-col overflow-hidden h-[70vh] lg:h-auto`}>
      <div className="p-3 border-b border-border flex items-center justify-between flex-shrink-0">
        <h2 className="text-[13px] font-semibold flex items-center gap-1.5">
          <MessageSquareText className="h-4 w-4 text-primary" />輪播文字・AI 修改
        </h2>
        <Button variant="ghost" size="icon" className="h-7 w-7" title="關閉（對話與未套用的建議會清掉）" disabled={loading} onClick={() => carousel.setTextChatOpen(false)}>
          <X className="h-4 w-4" />
        </Button>
      </div>

      <div className="flex-1 min-h-0 p-3 flex flex-col gap-2">
        {needKey && (
          <div className="flex-shrink-0">
            <Label className="mb-1 block text-xs">OpenRouter API Key</Label>
            <Input type="password" placeholder="sk-or-v1-..." value={apiKey} onChange={e => setApiKey(e.target.value)} className="font-mono text-xs h-8" autoComplete="off" />
          </div>
        )}
        <div className="flex-shrink-0">
          <Label className="mb-1 block text-xs">修改用模型（只送文字，可選便宜的模型）</Label>
          <ModelCombobox
            apiKey={apiKey}
            selectedId={model}
            selectedName={modelName}
            requireVision={false}
            onSelect={(id, name) => {
              setModel(id)
              setModelName(name)
              localStorage.setItem(LS_EDIT_MODEL, id)
              localStorage.setItem(LS_EDIT_MODEL_NAME, name)
            }}
          />
        </div>

        <ul className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-1.5 pr-1 select-text">
          {slides.map(s => {
            const change = live.get(s.id)
            return (
              <li
                key={s.id}
                className={`rounded-lg border p-2 cursor-pointer ${change ? 'border-primary bg-primary/5' : 'border-border'} ${s.id === carousel.activeIndex ? 'ring-2 ring-primary/20' : ''}`}
                title="點一下在畫布上看這張"
                onClick={() => { carousel.setActiveIndex(s.id); onChanged() }}
              >
                <div className="text-[10px] font-medium text-muted-foreground mb-0.5">{s.label}</div>
                <p className="text-sm">{(change ?? s).en || <span className="text-muted-foreground">（無英文）</span>}</p>
                <p className="text-xs text-muted-foreground">{(change ?? s).zh || '（無中文）'}</p>
                {change && <p className="text-[11px] text-muted-foreground line-through mt-1">{s.en}｜{s.zh}</p>}
              </li>
            )
          })}
        </ul>

        {live.size > 0 && (
          <div className="flex items-center gap-1 rounded-lg border border-primary/30 bg-primary/5 p-2 text-xs flex-shrink-0">
            <span className="flex-1">建議修改 {live.size} 張（框起來的）</span>
            <Button variant="ghost" size="sm" disabled={loading} onClick={() => setPending(new Map())}>捨棄</Button>
            <Button size="sm" disabled={loading} onClick={apply}><Check className="h-3.5 w-3.5" />套用</Button>
          </div>
        )}

        {history.length > 0 && (
          <div className="max-h-36 overflow-y-auto flex flex-col gap-1.5 text-xs flex-shrink-0 select-text">
            {history.map((m, i) => (
              <p key={i} className={`rounded-lg px-2.5 py-1.5 max-w-[90%] whitespace-pre-wrap ${m.role === 'user' ? 'self-end bg-primary/10' : 'self-start bg-muted'}`}>{m.text}</p>
            ))}
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 rounded-lg bg-destructive/10 border border-destructive/20 p-2.5 text-destructive text-xs flex-shrink-0">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex gap-2 items-end flex-shrink-0">
          <Textarea
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => {
              // 中文輸入法選字時的 Enter 不送出
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() }
            }}
            rows={3}
            placeholder="例：輪播 3 改得更口語；整組英文再短一點（Enter 送出，Shift+Enter 換行）"
            className="min-h-0 text-sm"
            disabled={loading}
          />
          <Button className="h-10 flex-shrink-0" disabled={loading || !input.trim()} onClick={send} title="送出">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </Button>
        </div>
      </div>
    </aside>
  )
}
