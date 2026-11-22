// The field a lane's name is typed in: renaming a lane, naming one just made in
// place, and the Add lane column. Enter saves, leaving the field saves what was
// typed, Escape closes it and stops there (so it never closes the drawer
// around it). The draft belongs to this field alone, so a live change to the
// board redraws around it and never empties it.

import { useEffect, useRef, useState } from "react";

export interface LaneNameInputProps {
  /** The saved name; empty for a lane not made yet. */
  value: string;
  placeholder?: string;
  label: string;
  /** Stays open and empties after each save, for naming several lanes in a row. */
  stayOpen?: boolean;
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
}

export function LaneNameInput({ value, placeholder, label, stayOpen, onSave, onClose }: LaneNameInputProps) {
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // Set once the field has said what it will do, so Enter and the blur after it save once.
  const done = useRef(false);

  useEffect(() => {
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, []);

  // A press on a surface that takes no focus doesn't always blur the field.
  useEffect(() => {
    const down = (event: PointerEvent): void => {
      const el = input.current;
      if (el && event.target instanceof Node && !el.contains(event.target)) el.blur();
    };
    document.addEventListener("pointerdown", down, true);
    return () => document.removeEventListener("pointerdown", down, true);
  }, []);

  const save = (leaving: boolean): void => {
    if (done.current || saving) return;
    const name = draft.trim();
    if (!name || (name === value && !stayOpen)) {
      if (!stayOpen || leaving) {
        done.current = true;
        onClose();
      }
      return;
    }
    if (!stayOpen || leaving) done.current = true;
    setSaving(true);
    onSave(name)
      .then(
        () => {
          if (stayOpen && !leaving) setDraft("");
          else onClose();
        },
        () => {
          // Said in a toast; the lane keeps the name it had, and an Add lane field keeps what was typed.
          if (!stayOpen || leaving) onClose();
        }
      )
      .finally(() => {
        setSaving(false);
        input.current?.focus({ preventScroll: true });
      });
  };

  return (
    <input
      ref={input}
      className="lane-name-input"
      type="text"
      maxLength={120}
      autoComplete="off"
      value={draft}
      placeholder={placeholder}
      aria-label={label}
      data-editing-field="lane-name"
      readOnly={saving}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={() => save(true)}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          done.current = true;
          onClose();
          return;
        }
        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          save(false);
        }
      }}
    />
  );
}
