import { LogoIcon, GearIcon, SunIcon, MoonIcon } from './icons.jsx';

export default function Header({ resolvedTheme, onToggleTheme, onOpenSettings }) {
  return (
    <header className="app-header">
      <div className="brand">
        <span className="brand-logo">
          <LogoIcon width={22} height={22} />
        </span>
        <div className="brand-text">
          <h1>AudioSnap</h1>
          <p>Extract audio from web videos</p>
        </div>
      </div>
      <div className="header-actions">
        <button
          type="button"
          className="icon-btn"
          onClick={onToggleTheme}
          title={resolvedTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        >
          {resolvedTheme === 'dark' ? <SunIcon /> : <MoonIcon />}
        </button>
        <button type="button" className="icon-btn" onClick={onOpenSettings} title="Settings">
          <GearIcon />
        </button>
      </div>
    </header>
  );
}
