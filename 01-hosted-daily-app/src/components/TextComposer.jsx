import { ArrowUp } from "lucide-react";

export default function TextComposer({ value, onChange, onSubmit, maxLength = 500 }) {
  const canSubmit = value.trim().length > 0;

  const handleSubmit = (e) => {
    e.preventDefault();
    if (canSubmit) onSubmit();
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="border-input bg-background focus-within:ring-ring relative flex min-h-11 w-full items-center rounded-[22px] border shadow-sm focus-within:ring-2 focus-within:ring-offset-2"
    >
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Message"
        maxLength={maxLength}
        className="placeholder:text-muted-foreground w-full flex-1 border-0 bg-transparent py-2 pr-14 pl-4 text-base outline-none"
      />
      <button
        type="submit"
        disabled={!canSubmit}
        aria-label="Send"
        className={`absolute right-2 flex h-7 items-center justify-center rounded-3xl px-3 transition-colors ${
          canSubmit
            ? "bg-primary text-primary-foreground hover:bg-primary/90 cursor-pointer"
            : "bg-secondary text-secondary-foreground cursor-not-allowed opacity-50"
        }`}
      >
        <ArrowUp className="h-5 w-5" strokeWidth={2} />
      </button>
    </form>
  );
}
