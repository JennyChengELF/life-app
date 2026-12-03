import type { ReactNode } from 'react';
import { Icon } from './Icon';

type DateSwitcherProps = {
  title: ReactNode;
  previousLabel: string;
  nextLabel: string;
  onPrevious: () => void;
  onNext: () => void;
  previousDisabled?: boolean;
  nextDisabled?: boolean;
  reset?: { label: string; onClick: () => void };
  titleAction?: { label: string; onClick: () => void };
};

export function DateSwitcher({ title, previousLabel, nextLabel, onPrevious, onNext, previousDisabled, nextDisabled, reset, titleAction }: DateSwitcherProps) {
  return (
    <div className="date-switcher">
      <button type="button" className="icon-btn date-switcher-arrow" aria-label={previousLabel} disabled={previousDisabled} onClick={onPrevious}>
        <Icon name="left" />
      </button>
      {titleAction ? (
        <div className="date-switcher-title date-switcher-actions">
          <button type="button" className="date-switcher-pick" aria-label={titleAction.label} aria-haspopup="dialog" onClick={titleAction.onClick}>
            {title}<Icon name="calendar" size={16} />
          </button>
          {reset && <button type="button" className="date-switcher-reset" onClick={reset.onClick}>{reset.label}</button>}
        </div>
      ) : reset ? (
        <button type="button" className="date-switcher-title" onClick={reset.onClick}>
          <span>{title}</span>
          <small>{reset.label}</small>
        </button>
      ) : <div className="date-switcher-title">{title}</div>}
      <button type="button" className="icon-btn date-switcher-arrow" aria-label={nextLabel} disabled={nextDisabled} onClick={onNext}>
        <Icon name="right" />
      </button>
    </div>
  );
}
