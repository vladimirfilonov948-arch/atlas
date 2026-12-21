import { useId } from 'react'
import { Check, Dumbbell, Wind, Pause } from 'lucide-react'

export function WarmupIcon({ size = 22 }: { size?: number }) {
  return <svg viewBox="0 0 32 36" width={size} height={size} fill="none" aria-hidden="true">
    <path d="M17 1c2 9-9 10-6 18-3-1-4-4-4-7C-5 24 6 35 16 35c14 0 19-17 8-24 0 3-1 5-3 6C25 8 19 3 17 1Z" fill="#ff8745" />
    <path d="M17 12c0 6-7 7-5 13-2 0-3-2-4-4-3 8 3 13 8 13 10 0 13-11 7-15 0 2-1 4-3 5 1-4 0-8-3-12Z" fill="#ffcc65"/>
    <path d="M16 23c-1 4-5 5-4 8 2 5 10 3 8-2-.5-2-2-4-4-6Z" fill="#fff3ba"/>
  </svg>
}

export function SetDial({ warmup, running, complete, rest, paused }: {
  warmup?: boolean; running?: boolean; complete?: boolean; paused?: boolean; rest?: number
}) {
  const gradient = useId()
  const fraction = rest === undefined ? 1 : Math.max(0, Math.min(1, rest))
  return <span className="set-dial" aria-hidden="true" data-running={running && !complete}>
    <svg viewBox="0 0 240 240" fill="none">
      <defs><linearGradient id={gradient} x1="0" x2="1" y1="0" y2="1">
        <stop stopColor="var(--shine)" /><stop offset="1" stopColor="var(--flare)" />
      </linearGradient></defs>
      <circle cx="120" cy="120" r="115" stroke="currentColor" strokeWidth="5" strokeDasharray="1 5.02" opacity=".55"/>
      <circle cx="120" cy="120" r="102" stroke="currentColor" strokeWidth="6" opacity=".12"/>
      <circle className="dial-arc" cx="120" cy="120" r="102" stroke={'url(#' + gradient + ')'} strokeWidth="6"
        strokeLinecap="round" pathLength="100" strokeDasharray="100" strokeDashoffset={100 * (1 - fraction)} transform="rotate(-90 120 120)" />
      {running && !complete && <circle className="dial-orbit" cx="120" cy="18" r="5" fill="#fff" />}
    </svg>
    <span>{paused ? <Pause fill="currentColor" /> : rest !== undefined ? <Wind /> : complete ? <Check /> : warmup ? <WarmupIcon size={34} /> : <Dumbbell />}</span>
  </span>
}
