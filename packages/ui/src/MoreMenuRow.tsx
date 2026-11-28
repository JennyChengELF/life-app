import { Icon, type IconName } from './Icon';

type MoreMenuRowProps = {
  icon: IconName;
  title: string;
  detail: string;
  onClick: () => void;
  warn?: boolean;
};

export function MoreMenuRow({ icon, title, detail, onClick, warn }: MoreMenuRowProps) {
  return (
    <button type="button" className={warn ? 'app-menu-row warn' : 'app-menu-row'} onClick={onClick}>
      <Icon name={icon} />
      <span className="more-label"><b>{title}</b><small>{detail}</small></span>
      <Icon name="right" size={18} />
    </button>
  );
}
