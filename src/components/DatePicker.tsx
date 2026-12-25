"use client";

import { useContext, useState, useRef, useEffect } from "react";
import { FieldId } from "@/components/ui";
import { useYearAccess } from "@/context/SocietyAccess";
import { completeDate, formatDate, parseDDMMYYYY, typedDate } from "@/lib/dateFormat";
import { getFinancialYearRange } from "@/lib/memberDues";

interface DatePickerProps {
  value: string; // dd/mm/yyyy format
  onChange: (value: string) => void;
  required?: boolean;
  className?: string;
}

/** The date chosen last: entries are mostly typed in by month, so the next one starts there. */
const last: { date: number | null } = { date: null };
const remember = (ddmmyyyy: string) => {
  last.date = parseDDMMYYYY(ddmmyyyy) ?? last.date;
};

const FIRST_YEAR = 1960;
/** Height of the calendar in a month that touches six weeks, with the space above it. */
const CALENDAR_HEIGHT = 368;

/**
 * A date, typed or taken from the calendar. In the pages of a financial year
 * the calendar opens in that year, and the day and month are enough to type.
 */
export function DatePicker({
  value,
  onChange,
  required = false,
  className = "",
}: DatePickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [currentDate, setCurrentDate] = useState<Date>(new Date());
  const range = getFinancialYearRange(useYearAccess().yearLabel);
  const inYear = (ms: number) => !range || (ms >= range.start && ms < range.end);
  const id = useContext(FieldId);
  const pickerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  /** The side of the field the calendar keeps to, so that a form's edge doesn't cut it off. */
  const [side, setSide] = useState<"left-0" | "right-0">("left-0");
  /** What a short form is made longer by while the calendar is open: it would end above the calendar's last lines. */
  const [longer, setLonger] = useState(0);
  const calendarRef = useRef<HTMLDivElement>(null);

  // Parse dd/mm/yyyy to Date object
  const parseDate = (ddmmyyyy: string): Date => {
    if (!ddmmyyyy) return new Date();
    const parts = ddmmyyyy.split("/");
    if (parts.length !== 3) return new Date();
    return new Date(
      parseInt(parts[2]),
      parseInt(parts[1]) - 1,
      parseInt(parts[0]),
    );
  };

  // Open on the month of the current value; when empty, on the month used
  // last, on today's, or at the beginning of the year that is open.
  const openPicker = () => {
    if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(value)) setCurrentDate(parseDate(value));
    else if (range) setCurrentDate(new Date(last.date !== null && inYear(last.date) ? last.date : inYear(Date.now()) ? Date.now() : range.start));
    const field = pickerRef.current?.getBoundingClientRect();
    if (field) {
      let form = pickerRef.current?.parentElement;
      while (form && getComputedStyle(form).overflowX === "visible") form = form.parentElement;
      const edges = form ? form.getBoundingClientRect() : { left: 0, right: window.innerWidth, bottom: Infinity };
      const wide = Math.max(window.innerWidth < 640 ? 260 : 288, window.innerWidth < 640 ? field.width : 0);
      setSide(field.left + wide > Math.min(edges.right, window.innerWidth) && field.right - wide >= Math.max(edges.left, 0) ? "right-0" : "left-0");
      setLonger(Math.max(Math.ceil(field.bottom + CALENDAR_HEIGHT - edges.bottom), 0));
    }
    setIsOpen(true);
  };
  useEffect(() => {
    if (isOpen) calendarRef.current?.scrollIntoView({ block: "nearest" });
  }, [isOpen]);
  const choose = (ddmmyyyy: string) => {
    remember(ddmmyyyy);
    onChange(ddmmyyyy);
  };
  /** Leaving the field, or Enter: "5/4" becomes the whole date. */
  const complete = () => {
    const full = completeDate(value, range);
    remember(full);
    if (full !== value) onChange(full);
  };

  // Get days in month
  const getDaysInMonth = (date: Date): number => {
    return new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  };

  // Get first day of month (0 = Sunday, 1 = Monday, etc.)
  const getFirstDayOfMonth = (date: Date): number => {
    return new Date(date.getFullYear(), date.getMonth(), 1).getDay();
  };

  // Handle date selection
  const handleSelectDate = (day: number) => {
    const selectedDate = new Date(
      currentDate.getFullYear(),
      currentDate.getMonth(),
      day,
    );
    choose(formatDate(selectedDate));
    setIsOpen(false);
  };

  // Navigate to previous month
  const handlePrevMonth = () => {
    setCurrentDate(
      new Date(currentDate.getFullYear(), currentDate.getMonth() - 1),
    );
  };

  // Navigate to next month
  const handleNextMonth = () => {
    setCurrentDate(
      new Date(currentDate.getFullYear(), currentDate.getMonth() + 1),
    );
  };

  // Close picker when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        pickerRef.current &&
        !pickerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    };

    // Closes the calendar only, not the dialog it is in.
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setIsOpen(false);
    };

    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      document.addEventListener("keydown", handleEscape, true);
      return () => {
        document.removeEventListener("mousedown", handleClickOutside);
        document.removeEventListener("keydown", handleEscape, true);
      };
    }
  }, [isOpen]);

  const daysInMonth = getDaysInMonth(currentDate);
  const firstDayOfMonth = getFirstDayOfMonth(currentDate);
  const days: (number | null)[] = [];

  // Add empty cells for days before month starts
  for (let i = 0; i < firstDayOfMonth; i++) {
    days.push(null);
  }

  // Add days of month
  for (let i = 1; i <= daysInMonth; i++) {
    days.push(i);
  }

  // Check if date is today
  const isToday = (day: number): boolean => {
    const today = new Date();
    return (
      day === today.getDate() &&
      currentDate.getMonth() === today.getMonth() &&
      currentDate.getFullYear() === today.getFullYear()
    );
  };

  // Check if date is selected
  const isSelected = (day: number): boolean => {
    if (!value) return false;
    const selectedDate = parseDate(value);
    return (
      day === selectedDate.getDate() &&
      currentDate.getMonth() === selectedDate.getMonth() &&
      currentDate.getFullYear() === selectedDate.getFullYear()
    );
  };

  const monthNames = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ];

  const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  // Latest first; the year shown is always among them.
  const latest = Math.max(new Date().getFullYear() + 10, currentDate.getFullYear());
  const years = Array.from({ length: latest - Math.min(FIRST_YEAR, currentDate.getFullYear()) + 1 }, (_, i) => latest - i);

  return (
    <div
      className="relative w-full"
      style={isOpen && longer ? { marginBottom: longer } : undefined}
      ref={pickerRef}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setIsOpen(false);
      }}
    >
      <input
        id={id}
        ref={inputRef}
        type="text"
        required={required}
        value={value}
        inputMode="numeric"
        autoComplete="off"
        onChange={(e) => {
          const typed = typedDate(e.target.value, e.target.selectionStart ?? undefined);
          onChange(typed);
          if (parseDDMMYYYY(typed) !== null) setCurrentDate(parseDate(typed));
        }}
        onBlur={complete}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          complete();
          // The form is sent: the calendar must not cover what it says.
          setIsOpen(false);
        }}
        onFocus={() => {
          if (!isOpen) openPicker();
        }}
        placeholder="dd/mm/yyyy"
        className={`input cursor-pointer pr-10 ${className}`}
      />

      {/* Calendar Icon */}
      <button
        type="button"
        tabIndex={-1}
        onClick={() => (isOpen ? setIsOpen(false) : openPicker())}
        className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
        aria-label="Open date picker"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
          <line x1="16" y1="2" x2="16" y2="6"></line>
          <line x1="8" y1="2" x2="8" y2="6"></line>
          <line x1="3" y1="10" x2="21" y2="10"></line>
        </svg>
      </button>

      {/* Calendar Popup */}
      {isOpen && (
        <div ref={calendarRef} className={`absolute top-full ${side} z-50 mt-1.5 w-full min-w-65 rounded-xl border border-slate-200 bg-white p-3 shadow-lg sm:w-72`}>
          {/* Header */}
          <div className="mb-3 flex items-center justify-between">
            <button
              type="button"
              tabIndex={-1}
              onClick={handlePrevMonth}
              className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100"
              aria-label="Previous month"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polyline points="15 18 9 12 15 6"></polyline>
              </svg>
            </button>

            <div className="flex gap-1">
              <select
                aria-label="Month"
                tabIndex={-1}
                className="cursor-pointer rounded-md border border-slate-200 bg-white px-1 py-1 text-sm font-semibold text-slate-900"
                value={currentDate.getMonth()}
                onChange={(e) => setCurrentDate(new Date(currentDate.getFullYear(), Number(e.target.value)))}
              >
                {monthNames.map((name, i) => (
                  <option key={name} value={i}>
                    {name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Year"
                tabIndex={-1}
                className="cursor-pointer rounded-md border border-slate-200 bg-white px-1 py-1 text-sm font-semibold text-slate-900"
                value={currentDate.getFullYear()}
                onChange={(e) => setCurrentDate(new Date(Number(e.target.value), currentDate.getMonth()))}
              >
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              tabIndex={-1}
              onClick={handleNextMonth}
              className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100"
              aria-label="Next month"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polyline points="9 18 15 12 9 6"></polyline>
              </svg>
            </button>
          </div>

          {/* Day Names */}
          <div className="grid grid-cols-7 gap-1 mb-2">
            {dayNames.map((day) => (
              <div
                key={day}
                className="py-1 text-center text-xs font-semibold text-slate-500"
              >
                {day}
              </div>
            ))}
          </div>

          {/* Days Grid */}
          <div className="grid grid-cols-7 gap-1">
            {days.map((day, index) => (
              <button
                key={index}
                type="button"
                tabIndex={-1}
                onClick={() => day !== null && handleSelectDate(day)}
                disabled={day === null}
                className={`
                    h-9 w-full rounded-md text-sm font-medium transition-colors
                  ${
                    day === null
                      ? "cursor-default text-slate-200"
                      : isSelected(day)
                        ? "bg-blue-600 text-white hover:bg-blue-700"
                        : isToday(day)
                          ? "bg-blue-50 font-bold text-blue-700 hover:bg-blue-100"
                          : "text-slate-900 hover:bg-slate-100"
                  }
                `}
              >
                {day}
              </button>
            ))}
          </div>

          {/* Quick Actions */}
          <div className="mt-3 flex gap-2 border-t border-slate-100 pt-3">
            {inYear(new Date().setHours(0, 0, 0, 0)) && (
              <button
                type="button"
                tabIndex={-1}
                onClick={() => {
                  const today = new Date();
                  setCurrentDate(today);
                  choose(formatDate(today));
                  setIsOpen(false);
                }}
                className="btn btn-ghost btn-sm flex-1 text-blue-700"
              >
                Today
              </button>
            )}
            <button
              type="button"
              tabIndex={-1}
              onClick={() => {
                onChange("");
                setIsOpen(false);
              }}
              className="btn btn-ghost btn-sm flex-1"
            >
              Clear
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
