"use client"

import * as React from "react"
import * as TooltipPrimitive from "@radix-ui/react-tooltip"

import { cn } from "@/lib/utils"

function TooltipProvider({
  delayDuration = 0,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      {...props}
    />
  )
}

function Tooltip({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  return (
    <TooltipProvider>
      <TooltipPrimitive.Root data-slot="tooltip" {...props} />
    </TooltipProvider>
  )
}

function TooltipTrigger({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />
}

function TooltipContent({
  className,
  sideOffset = 6,
  children,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        className={cn(
          // тёмное стекло: волосяная рамка, глубокая мягкая тень — пузырь
          // «вытекает» из значка (анимация в globals.css, origin у стрелки)
          "z-50 w-fit origin-(--radix-tooltip-content-transform-origin)",
          "rounded-xl border border-white/10 bg-slate-900/95 text-zinc-50 backdrop-blur-md",
          "px-3 py-2 text-xs font-normal leading-relaxed text-balance",
          "shadow-[0_12px_40px_-12px_rgba(15,23,42,0.55),0_4px_14px_-6px_rgba(15,23,42,0.4)]",
          className
        )}
        {...props}
      >
        {children}
        {/* стрелка в цвет пузыря; волосяная рамка — по внешним граням,
            чтобы наконечник не выглядел «приклеенным» (стороны — из CSS) */}
        <TooltipPrimitive.Arrow
          data-tooltip-arrow=""
          className="fill-slate-900 z-50 size-2.5 translate-y-[calc(-50%_-_1px)] rotate-45 rounded-[2px] border-white/10"
        />
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  )
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }
