import { useState } from 'react';

/**
 * A list editor: type a value and press Enter (or comma) to add it, click x to
 * remove one. Repeats that differ only by capital letters are ignored.
 */
export default function ChipInput({ value, onChange, placeholder }) {
  const [draft, setDraft] = useState('');

  const add = (text) => {
    const clean = text.trim();
    if (!clean) return;
    if (value.some((item) => item.toLowerCase() === clean.toLowerCase())) {
      setDraft('');
      return;
    }
    onChange([...value, clean]);
    setDraft('');
  };

  const onKeyDown = (e) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      add(draft);
    } else if (e.key === 'Backspace' && !draft && value.length) {
      onChange(value.slice(0, -1));
    }
  };

  return (
    <div className="chip-input">
      {value.map((item) => (
        <span className="chip" key={item}>
          {item}
          <button type="button" aria-label={`Remove ${item}`} onClick={() => onChange(value.filter((v) => v !== item))}>
            ×
          </button>
        </span>
      ))}
      <input
        value={draft}
        placeholder={value.length ? '' : placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => add(draft)}
      />
    </div>
  );
}
