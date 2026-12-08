'use client'

/**
 * Анимация запуска приложения (splash): тёмный фон, едущий грузовик,
 * штрихи дороги, логотип АЭМЗ и полоса загрузки. Показывается при каждом
 * открытии приложения, минимум 2,1 с; ждёт гидрацию стора, затем плавно
 * гаснет. После старта рейса больше не появляется — только запуск.
 */

import { useEffect, useRef, useState } from 'react'
import { useAzmz } from '@/lib/store'

const MIN_SHOW_MS = 2100
const FADE_MS = 520

export function SplashScreen({ onDone }: { onDone: () => void }) {
  const hydrated = useAzmz((s) => s.hydrated)
  const [leaving, setLeaving] = useState(false)
  const minDoneRef = useRef(false)
  const hydratedRef = useRef(hydrated)
  const leavingRef = useRef(false)
  const onDoneRef = useRef(onDone)

  useEffect(() => {
    onDoneRef.current = onDone
  }, [onDone])

  // все setState — внутри таймеров (без каскадных рендеров из тела эффекта)
  useEffect(() => {
    const finish = () => {
      if (leavingRef.current) return
      leavingRef.current = true
      setLeaving(true)
      setTimeout(() => onDoneRef.current(), FADE_MS)
    }
    // минимум 2,1 с на анимацию запуска
    const tMin = setTimeout(() => {
      minDoneRef.current = true
      if (hydratedRef.current) setTimeout(finish, 0)
    }, MIN_SHOW_MS)
    // страховка: гидрация подвисла (нет сети) — всё равно впускаем
    const tMax = setTimeout(finish, 6000)
    return () => {
      clearTimeout(tMin)
      clearTimeout(tMax)
    }
  }, [])

  // стор готов: если минимум уже отыграл — уходим
  useEffect(() => {
    hydratedRef.current = hydrated
    if (hydrated && minDoneRef.current && !leavingRef.current) {
      const t = setTimeout(() => {
        if (leavingRef.current) return
        leavingRef.current = true
        setLeaving(true)
        setTimeout(() => onDoneRef.current(), FADE_MS)
      }, 0)
      return () => clearTimeout(t)
    }
  }, [hydrated])

  return (
    <div
      className={`absolute inset-0 z-[100] bg-[#0A1420] overflow-hidden flex flex-col items-center justify-center select-none pointer-events-none transition-opacity duration-500 ${
        leaving ? 'opacity-0' : 'opacity-100'
      }`}
      aria-hidden
    >
      {/* мягкое оранжевое свечение */}
      <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-[420px] h-[420px] rounded-full bg-[#F97316]/12 blur-3xl azmz-sp-glow" />

      {/* едущая дорога: две полосы со штрихами */}
      <div className="relative w-[240px] h-[64px] mb-7">
        <div className="absolute left-0 right-0 top-1/2 h-[3px] -translate-y-[9px] bg-[#F97316]/70 azmz-sp-dash-fast" />
        <div className="absolute left-0 right-0 top-1/2 h-[2px] translate-y-[11px] bg-white/25 azmz-sp-dash-slow" />

        {/* грузовик едет слева и тормозит в центре */}
        <div className="absolute top-1/2 -translate-y-1/2 azmz-sp-truck">
          <svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="#F97316" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2" />
            <path d="M15 18h-5" />
            <path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.62l-3.48-4.35A1 1 0 0 0 17.52 8H14" />
            <circle cx="17" cy="18" r="2" />
            <circle cx="7" cy="18" r="2" />
          </svg>
        </div>

        {/* стоп-точка финиша справа */}
        <div className="absolute right-0 top-1/2 -translate-y-1/2 azmz-sp-flag">
          <span className="block h-2.5 w-2.5 rounded-full bg-white/80" />
        </div>
      </div>

      {/* логотип */}
      <div className="azmz-sp-logo flex flex-col items-center">
        <div className="text-white text-[44px] font-black leading-none tracking-[0.32em] pl-[0.32em]">
          АЭМЗ
        </div>
        <div className="mt-2.5 text-[13px] font-semibold text-[#F97316] tracking-wide">
          Приложение водителя
        </div>
      </div>

      {/* полоса загрузки */}
      <div className="absolute bottom-16 left-1/2 -translate-x-1/2 w-[150px]">
        <div className="h-[3px] rounded-full bg-white/12 overflow-hidden">
          <div className="h-full rounded-full bg-[#F97316] azmz-sp-bar" />
        </div>
        <div className="mt-2.5 text-center text-[10.5px] text-white/40 tracking-wide">
          Заявки из 1С · навигация · офлайн
        </div>
      </div>

      <style jsx global>{`
        .azmz-sp-glow {
          animation: azmz-sp-breathe 2.4s ease-in-out infinite;
        }
        @keyframes azmz-sp-breathe {
          0%, 100% { opacity: 0.55; transform: translateX(-50%) scale(1); }
          50% { opacity: 1; transform: translateX(-50%) scale(1.12); }
        }
        /* штрихи разметки бегут: фон движется по X бесконечно */
        .azmz-sp-dash-fast {
          background-image: linear-gradient(90deg, #f97316 0 26px, transparent 26px 52px);
          background-size: 52px 3px;
          background-repeat: repeat-x;
          animation: azmz-sp-road 0.9s linear infinite;
        }
        .azmz-sp-dash-slow {
          background-image: linear-gradient(90deg, rgba(255,255,255,0.35) 0 18px, transparent 18px 44px);
          background-size: 44px 2px;
          background-repeat: repeat-x;
          animation: azmz-sp-road 1.6s linear infinite;
        }
        @keyframes azmz-sp-road {
          from { background-position-x: 0; }
          to { background-position-x: -52px; }
        }
        .azmz-sp-truck {
          left: -12%;
          animation: azmz-sp-drive 1.15s cubic-bezier(0.16, 0.84, 0.3, 1) forwards;
        }
        @keyframes azmz-sp-drive {
          0% { left: -18%; transform: translateY(-50%) scale(0.9); }
          78% { left: 58%; transform: translateY(-50%) scale(1); }
          100% { left: 54%; transform: translateY(-50%) scale(1); }
        }
        .azmz-sp-flag {
          right: 4%;
          animation: azmz-sp-flag-in 0.5s ease-out 0.85s both;
        }
        @keyframes azmz-sp-flag-in {
          from { opacity: 0; transform: translateY(-50%) scale(0.4); }
          to { opacity: 1; transform: translateY(-50%) scale(1); }
        }
        .azmz-sp-logo {
          animation: azmz-sp-logo-in 0.7s cubic-bezier(0.2, 0.9, 0.3, 1) 0.35s both;
        }
        @keyframes azmz-sp-logo-in {
          from { opacity: 0; transform: translateY(14px) scale(0.94); letter-spacing: 0.6em; }
          to { opacity: 1; transform: none; }
        }
        .azmz-sp-bar {
          width: 0%;
          animation: azmz-sp-load 1.85s cubic-bezier(0.3, 0.6, 0.4, 1) 0.15s forwards;
        }
        @keyframes azmz-sp-load {
          from { width: 0%; }
          to { width: 100%; }
        }
      `}</style>
    </div>
  )
}
