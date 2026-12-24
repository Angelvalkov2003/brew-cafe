export const INSTAGRAM = "https://www.instagram.com/brew.cafe26/";

export function InstagramLink() {
  return (
    <a href={INSTAGRAM} target="_blank" rel="noreferrer" aria-label="BREW в Instagram" className="-mr-2 grid size-11 shrink-0 place-items-center hover:text-olive-light">
      <svg viewBox="0 0 24 24" className="size-7" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <rect x="3" y="3" width="18" height="18" rx="5" />
        <circle cx="12" cy="12" r="4.2" />
        <circle cx="17.2" cy="6.8" r="1.2" fill="currentColor" stroke="none" />
      </svg>
    </a>
  );
}
