import { Icon, type IconName } from './Icon';

type MoreMenuRowProps = {
  icon: IconName;
  title: string;
  detail: string;
  onClick?: () => void;
  warn?: boolean;
};

export function MoreMenuRow({ icon, title, detail, onClick, warn }: MoreMenuRowProps) {
  const label = <span className="more-label"><b>{title}</b><small>{detail}</small></span>;
  if (!onClick) return <div className="app-menu-row app-menu-row-info"><Icon name={icon} />{label}</div>;
  return (
    <button type="button" className={warn ? 'app-menu-row warn' : 'app-menu-row'} onClick={onClick}>
      <Icon name={icon} />
      {label}
      <Icon name="right" size={18} />
    </button>
  );
}

// 2026-12-05 使用者決定：同次部署的 APP 共用版本號及台灣更新日期。
export function VersionMenuRow() {
  const version = import.meta.env.VITE_APP_VERSION as string | undefined;
  const buildDate = import.meta.env.VITE_APP_BUILD_DATE as string | undefined;
  const dateLabel = buildDate ? '更新日期 ' + buildDate.replaceAll('-', '/') : '';
  const detail = version ? [version, dateLabel].filter(Boolean).join(' · ') : '本機建置';
  return <MoreMenuRow icon="tag" title="版本" detail={detail} />;
}
