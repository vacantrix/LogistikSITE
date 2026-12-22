"use client"

import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * Таблицы платформы «АЭМЗ Поток» — единый аккуратный вид:
 *  • рамка и скругление у контейнера, лёгкая тень — таблица «карточкой»;
 *  • шапка на светлом фоне: компактный жирный текст в верхнем регистре
 *    с разрядкой — колонки читаются не вглядываясь;
 *  • строки через одну чуть подсвечены (зебра), при наведении — мягкий
 *    голубой фон;
 *  • увеличенные отступы ячеек: таблицы не «слипаются» на широких экранах.
 * Все таблицы разделов собираются на этих примитивах — вид обновляется
 * везде сразу (реестры, справочники, шаблоны, журнал и т.д.).
 */

function Table({ className, ...props }: React.ComponentProps<"table">) {
  return (
    <div
      data-slot="table-container"
      className="relative w-full overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm"
    >
      <table
        data-slot="table"
        className={cn("w-full caption-bottom text-sm", className)}
        {...props}
      />
    </div>
  )
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn(
        "sticky top-0 z-10 bg-slate-50/95 backdrop-blur-sm [&_tr]:border-b [&_tr]:border-slate-200",
        className,
      )}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  )
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "bg-slate-50 font-semibold text-slate-800 border-t border-slate-200 [&>tr]:last:border-b-0",
        className,
      )}
      {...props}
    />
  )
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "border-b border-slate-100 transition-colors",
        "odd:bg-white even:bg-slate-50/50",
        "hover:bg-sky-50/70 data-[state=selected]:bg-sky-100/60",
        className,
      )}
      {...props}
    />
  )
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "h-11 px-3 text-left align-middle font-bold whitespace-nowrap",
        "text-[11px] uppercase tracking-wider text-slate-500",
        "[&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        className,
      )}
      {...props}
    />
  )
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "px-3 py-2.5 align-middle text-slate-700 whitespace-nowrap",
        "[&:has([role=checkbox])]:pr-0 [&>[role=checkbox]]:translate-y-[2px]",
        className,
      )}
      {...props}
    />
  )
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("mt-4 text-sm text-slate-500", className)}
      {...props}
    />
  )
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableRow,
  TableHead,
  TableCell,
  TableCaption,
}
