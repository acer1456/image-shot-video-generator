import { useState } from 'react'
import { ClipboardPaste, Check, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { parseCarouselText } from '@/lib/carouselText'
import type { CaptionData } from '@/types'
import type { CarouselSlides } from '@/hooks/useCarouselSlides'

interface CarouselPastePanelProps {
  carousel: CarouselSlides
  lastCaptionStyle: Partial<CaptionData> | null
  /** 筆記打開時暫時藏起來，貼上的文字保留 */
  hidden: boolean
  onChanged: () => void
}

/** 貼上文字產生輪播（左欄）：一張一段英文＋中文；已有輪播就照順序換字、取景不動 */
export function CarouselPastePanel({ carousel, lastCaptionStyle, hidden, onChanged }: CarouselPastePanelProps) {
  const [text, setText] = useState('')
  const parsed = parseCarouselText(text)
  const existing = carousel.endSlide - carousel.firstSlide
  const added = Math.max(0, parsed.length - existing)
  const removed = Math.max(0, existing - parsed.length)

  return (
    <aside className={`${hidden ? 'hidden' : 'flex'} w-full lg:w-80 flex-shrink-0 rounded-2xl border border-border bg-card flex-col overflow-hidden h-[70vh] lg:h-auto`}>
      <div className="p-3 border-b border-border flex items-center justify-between flex-shrink-0">
        <h2 className="text-[13px] font-semibold flex items-center gap-1.5">
          <ClipboardPaste className="h-4 w-4 text-primary" />貼上文字產生輪播
        </h2>
        <Button variant="ghost" size="icon" className="h-7 w-7" title="關閉" onClick={() => carousel.setPasteOpen(false)}>
          <X className="h-4 w-4" />
        </Button>
      </div>

      <div className="flex-1 min-h-0 p-3 flex flex-col gap-2">
        <Textarea
          value={text}
          onChange={e => setText(e.target.value)}
          placeholder={'**輪播 01**\n\nHe hasn\'t left yet.\n\n他還沒有離開。\n\n---\n\n**輪播 02**\n…'}
          className="flex-1 min-h-40 text-sm font-mono"
        />
        <p className="text-[11px] text-muted-foreground leading-relaxed flex-shrink-0">
          用 <code>---</code> 或「**輪播 01**」分張；英文進主字幕、中文進副字幕，*斜體* 行會略過。
        </p>

        {parsed.length > 0 && (
          <ul className="max-h-48 overflow-y-auto flex flex-col gap-1 pr-1 flex-shrink-0">
            {parsed.map((s, i) => (
              <li key={i} className="rounded-lg border border-border p-2">
                <div className="text-[10px] font-medium text-muted-foreground">輪播 {i + 1}</div>
                <p className="text-sm">{s.en || <span className="text-muted-foreground">（無英文）</span>}</p>
                <p className="text-xs text-muted-foreground">{s.zh || '（無中文）'}</p>
              </li>
            ))}
          </ul>
        )}

        <div className="text-xs flex-shrink-0 space-y-0.5">
          {existing > 0 ? (
            <>
              <p>替換 {Math.min(existing, parsed.length)} 張的文字，取景位置不變</p>
              {added > 0 && <p>在封底前新增 {added} 張（整幅畫，位置再自己調）</p>}
              {removed > 0 && <p className="text-destructive">刪除最後 {removed} 張多出來的輪播（可復原）</p>}
            </>
          ) : (
            parsed.length > 0 && <p>產生 {parsed.length} 張（整幅畫，位置再自己調）</p>
          )}
        </div>

        <Button
          className="w-full h-9 text-sm font-semibold flex-shrink-0"
          disabled={!parsed.length}
          onClick={() => { carousel.applyTexts(parsed, lastCaptionStyle); onChanged() }}
        >
          <Check className="h-4 w-4" />{existing > 0 ? '替換輪播文字' : `產生 ${parsed.length} 張輪播`}
        </Button>
      </div>
    </aside>
  )
}
