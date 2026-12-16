"use client";

import { useState, useRef, useEffect } from "react";
import { formatDate } from "@/lib/dateFormat";

interface DatePickerProps {
  value: string; // dd/mm/yyyy format
  onChange: (value: string) => void;
  required?: boolean;
  className?: string;
}

export function DatePicker({
  value,
  onChange,
  required = false,
  className = "",
}: DatePickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [currentDate, setCurrentDate] = useState<Date>(new Date());
  const pickerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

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

  // Open on the month of the current value (or today when empty)
  const openPicker = () => {
    if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(value)) {
      setCurrentDate(parseDate(value));
    }
    setIsOpen(true);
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
    const ddmmyyyy = formatDate(selectedDate);
    onChange(ddmmyyyy);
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

    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => {
        document.removeEventListener("mousedown", handleClickOutside);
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

  return (
    <div className="relative w-full" ref={pickerRef}>
      <input
        ref={inputRef}
        type="text"
        required={required}
        value={value}
        onChange={(e) => {
          const inputValue = e.target.value;
          // Allow typing in dd/mm/yyyy format
          if (
            inputValue === "" ||
            /^\d{0,2}(\/\d{0,2}(\/\d{0,4})?)?$/.test(inputValue)
          ) {
            onChange(inputValue);
            // Try to parse and update currentDate if valid
            if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(inputValue)) {
              setCurrentDate(parseDate(inputValue));
            }
          }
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
        <div className="absolute top-full left-0 z-50 mt-1.5 w-full min-w-65 rounded-xl border border-slate-200 bg-white p-3 shadow-lg sm:w-72">
          {/* Header */}
          <div className="mb-3 flex items-center justify-between">
            <button
              type="button"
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

            <div className="text-center text-sm font-semibold text-slate-900">
              {monthNames[currentDate.getMonth()]} {currentDate.getFullYear()}
            </div>

            <button
              type="button"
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
            <button
              type="button"
              onClick={() => {
                const today = new Date();
                setCurrentDate(today);
                onChange(formatDate(today));
                setIsOpen(false);
              }}
              className="btn btn-ghost btn-sm flex-1 text-blue-700"
            >
              Today
            </button>
            <button
              type="button"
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
