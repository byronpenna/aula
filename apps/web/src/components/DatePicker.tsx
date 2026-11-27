import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DayPicker } from "@daypicker/react";
import { es } from "@daypicker/react/locale/es";
import "@daypicker/react/style.css";
import { formatDateOnly, parseDateOnly } from "../lib/dates";
import { CalendarIcon } from "./icons";
import "./DatePicker.css";

function toIsoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${String(date.getFullYear()).padStart(4, "0")}-${month}-${day}`;
}

function parseTypedDate(text: string): string | undefined {
  const trimmed = text.trim();
  if (!trimmed) return "";
  const compact = /^(\d{2})(\d{2})(\d{4})$/.exec(trimmed);
  const separated = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  const match = compact ?? separated;
  if (!match) return undefined;
  const [, day, month, year] = match;
  const iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  return toIsoDate(parseDateOnly(iso)) === iso ? iso : undefined;
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  id?: string;
  name?: string;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  "aria-invalid"?: boolean;
  "aria-required"?: boolean;
  "aria-describedby"?: string;
}

export function DatePicker({
  value,
  onChange,
  onBlur,
  id,
  name,
  placeholder = "dd/mm/yyyy",
  className,
  disabled,
  "aria-invalid": externalInvalid,
  "aria-describedby": describedBy,
  ...rest
}: Props) {
  const [isOpen, setIsOpen] = useState(false);
  const [draft, setDraft] = useState<{ text: string; value: string } | null>(null);
  const [showError, setShowError] = useState(false);
  const dialogId = useId();
  const errorId = `${dialogId}-error`;
  const editing = draft?.value === value ? draft.text : null;
  const invalid = editing !== null && parseTypedDate(editing) === undefined;
  const fieldRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const selected = value ? parseDateOnly(value) : undefined;
  const year = new Date().getFullYear();
  const selectedYear = selected?.getFullYear() ?? year;

  useLayoutEffect(() => {
    if (!isOpen) return;
    function positionDialog() {
      const field = fieldRef.current;
      const dialog = dialogRef.current;
      if (!field || !dialog) return;
      const rect = field.getBoundingClientRect();
      const viewport = document.documentElement;
      const left = Math.max(8, Math.min(rect.left, viewport.clientWidth - dialog.offsetWidth - 8));
      const top = rect.bottom + dialog.offsetHeight + 12 <= viewport.clientHeight
        ? rect.bottom + 4
        : Math.max(8, rect.top - dialog.offsetHeight - 4);
      dialog.style.left = `${left}px`;
      dialog.style.top = `${top}px`;
    }
    positionDialog();
    window.addEventListener("resize", positionDialog);
    window.addEventListener("scroll", positionDialog, true);
    return () => {
      window.removeEventListener("resize", positionDialog);
      window.removeEventListener("scroll", positionDialog, true);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;

    function dismissOutside(event: Event) {
      const target = event.target;
      if (!(target instanceof Node) || fieldRef.current?.contains(target) || dialogRef.current?.contains(target)) {
        return;
      }
      setIsOpen(false);
      onBlur?.();
    }

    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setIsOpen(false);
      onBlur?.();
      inputRef.current?.focus();
    }

    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("focusin", dismissOutside);
    document.addEventListener("keydown", dismissOnEscape, true);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("focusin", dismissOutside);
      document.removeEventListener("keydown", dismissOnEscape, true);
    };
  }, [isOpen, onBlur]);

  useEffect(() => {
    const input = inputRef.current;
    const form = input?.form;
    if (!input || !form || !invalid || disabled) return;

    // Some forms use React Hook Form with noValidate. Block an invalid draft
    // there too, so a previous valid date cannot be submitted by accident.
    function preventInvalidSubmit(event: Event) {
      event.preventDefault();
      event.stopPropagation();
      setShowError(true);
      input?.focus();
    }

    form.addEventListener("submit", preventInvalidSubmit, true);
    return () => form.removeEventListener("submit", preventInvalidSubmit, true);
  }, [invalid, disabled]);

  function finishEditing() {
    if (invalid) {
      setShowError(true);
    } else {
      setDraft(null);
      setShowError(false);
    }
    onBlur?.();
  }

  function pick(date: Date | undefined) {
    onChange(date ? toIsoDate(date) : "");
    setDraft(null);
    setShowError(false);
    setIsOpen(false);
    onBlur?.();
    inputRef.current?.focus();
  }

  return (
    <div ref={fieldRef} className="relative">
      <div className="relative">
        <input
          ref={inputRef}
          type="text"
          id={id}
          inputMode="numeric"
          disabled={disabled}
          value={editing ?? (value ? formatDateOnly(value) : "")}
          onChange={(event) => {
            const text = event.target.value;
            const iso = parseTypedDate(text);
            setDraft({ text, value: iso ?? value });
            setShowError(false);
            if (iso !== undefined && iso !== value) onChange(iso);
          }}
          onBlur={finishEditing}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter" && editing !== null) {
              event.preventDefault();
              finishEditing();
            }
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setIsOpen(true);
            }
            if (event.key === "Escape" && editing !== null) {
              setDraft(null);
              setShowError(false);
            }
          }}
          placeholder={placeholder}
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          aria-controls={isOpen ? dialogId : undefined}
          {...rest}
          aria-invalid={externalInvalid || (invalid && showError) || undefined}
          aria-describedby={invalid && showError ? [describedBy, errorId].filter(Boolean).join(" ") : describedBy}
          className={`${
            className ??
            "focus-ring w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm disabled:bg-slate-50 disabled:text-slate-400"
          } pr-8`}
        />
        {name && <input type="hidden" name={name} value={value} disabled={disabled} />}
        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          disabled={disabled}
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          aria-controls={isOpen ? dialogId : undefined}
          title="Elegir fecha"
          aria-label="Elegir fecha"
          className="focus-ring absolute inset-y-0 right-0 flex items-center rounded-md px-2 text-slate-400 hover:text-brand-600 disabled:text-slate-300"
        >
          <CalendarIcon className="h-4 w-4" />
        </button>
      </div>
      {invalid && showError && (
        <p id={errorId} role="alert" className="mt-1 text-xs text-red-700">
          Escribe una fecha válida en formato dd/mm/aaaa.
        </p>
      )}
      {isOpen && !disabled && createPortal(
        <div
          ref={dialogRef}
          id={dialogId}
          role="dialog"
          aria-label="Elegir fecha"
          className="fixed z-[100] max-h-[calc(100dvh-1rem)] max-w-[calc(100vw-1rem)] overflow-auto rounded-xl border border-brand-100 bg-white p-3 shadow-lg"
        >
          <DayPicker
            className="aula-calendar"
            mode="single"
            // Tocar el día ya elegido no lo borra (para eso está "Quitar fecha"):
            // sin `required`, react-day-picker lo deselecciona y la fecha se pierde.
            required
            autoFocus
            locale={es}
            weekStartsOn={1}
            captionLayout="dropdown"
            navLayout="after"
            startMonth={new Date(Math.min(year - 120, selectedYear), 0)}
            endMonth={new Date(Math.max(year + 30, selectedYear), 11)}
            defaultMonth={selected}
            selected={selected}
            onSelect={pick}
          />
          {value && (
            <button
              type="button"
              onClick={() => pick(undefined)}
              className="focus-ring mt-2 w-full rounded-md border border-slate-200 py-1 text-xs text-slate-600 hover:bg-slate-50"
            >
              Quitar fecha
            </button>
          )}
        </div>,
        fieldRef.current?.closest("dialog") ?? document.body,
      )}
    </div>
  );
}
