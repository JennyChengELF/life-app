import type { ReactNode } from 'react';
import { Icon } from './Icon';

type DateSwitcherProps = {
  title: ReactNode;
  previousLabel: string;
  nextLabel: string;
  onPrevious: () => void;
  onNext: () => void;
  nextDisabled?: boolean;
  reset?: { label: string; onClick: () => void };
};

export function DateSwitcher({ title, previousLabel, nextLabel, onPrevious, onNext, nextDisabled, reset }: DateSwitcherProps) {
  return (
    <div className="date-switcher">
      <button type="button" className="icon-btn date-switcher-arrow" aria-label={previousLabel} onClick={onPrevious}>
        <Icon name="left" />
      </button>
      {reset ? (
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
