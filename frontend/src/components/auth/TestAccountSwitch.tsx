/**
 * "Test data" switch on the sign-in and forgot-password pages. Test data and real data are separate worlds: a test
 * account and a real account may share an e-mail or Student ID, so this says which one is meant. Off: real account.
 */
export function TestAccountSwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="flex items-start gap-3">
      <button
        type="button"
        role="switch"
        id="test-account"
        aria-checked={checked}
        aria-describedby="test-account-help"
        onClick={() => onChange(!checked)}
        className="relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
        style={{
          background: checked
            ? "var(--brand)"
            : "color-mix(in oklab, var(--muted-foreground) 30%, transparent)",
        }}
      >
        <span
          aria-hidden="true"
          className={`absolute top-0.5 size-4 rounded-full bg-white shadow transition-[left] duration-200 ${checked ? "left-4.5" : "left-0.5"}`}
        />
      </button>
      <div>
        <label htmlFor="test-account" className="cursor-pointer text-sm text-foreground">
          Test data
        </label>
        <p id="test-account-help" className="text-xs text-muted-foreground">
          {checked
            ? "Signing in to a test account."
            : "Off: your real account. Turn on only for a test account."}
        </p>
      </div>
    </div>
  );
}
