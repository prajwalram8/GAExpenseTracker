import type { SVGProps } from 'react';

interface IconProps extends SVGProps<SVGSVGElement> {
  size?: number;
}

function SvgBase({ size = 16, className, children, ...rest }: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className ? `ui-icon ${className}` : 'ui-icon'}
      {...rest}
    >
      {children}
    </svg>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path d="M4.5 10.5 8.2 14.2 15.5 6" />
    </SvgBase>
  );
}

export function AlertIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path d="M10 3.2 17.5 16.5H2.5L10 3.2Z" />
      <path d="M10 8v4" />
      <circle cx="10" cy="14.2" r="0.6" fill="currentColor" stroke="none" />
    </SvgBase>
  );
}

export function ErrorIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <circle cx="10" cy="10" r="7.5" />
      <path d="m7.5 7.5 5 5M12.5 7.5l-5 5" />
    </SvgBase>
  );
}

export function InfoIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <circle cx="10" cy="10" r="7.5" />
      <path d="M10 9.2v4.3" />
      <circle cx="10" cy="6.6" r="0.7" fill="currentColor" stroke="none" />
    </SvgBase>
  );
}

export function ClockIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <circle cx="10" cy="10" r="7.5" />
      <path d="M10 6v4l2.8 1.6" />
    </SvgBase>
  );
}

export function ChevronDownIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path d="m5.5 7.8 4.5 4.5 4.5-4.5" />
    </SvgBase>
  );
}

export function CloseIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path d="m5.5 5.5 9 9M14.5 5.5l-9 9" />
    </SvgBase>
  );
}

export function SettingsIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <circle cx="10" cy="10" r="2.6" />
      <path d="M10 2.8v1.6M10 15.6v1.6M4.9 4.9l1.1 1.1M14 14l1.1 1.1M2.8 10h1.6M15.6 10h1.6M4.9 15.1 6 14M14 6l1.1-1.1" />
    </SvgBase>
  );
}

export function SunIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <circle cx="10" cy="10" r="3.4" />
      <path d="M10 2.5v1.6M10 15.9v1.6M4.7 4.7l1.1 1.1M14.2 14.2l1.1 1.1M2.5 10h1.6M15.9 10h1.6M4.7 15.3l1.1-1.1M14.2 5.8l1.1-1.1" />
    </SvgBase>
  );
}

export function MoonIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path d="M15.8 12.6A6.5 6.5 0 0 1 7.4 4.2a6.7 6.7 0 1 0 8.4 8.4Z" />
    </SvgBase>
  );
}

export function MonitorIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <rect x="2.8" y="3.5" width="14.4" height="10" rx="1.8" />
      <path d="M7 16.5h6M10 13.5v3" />
    </SvgBase>
  );
}

export function SpinnerIcon(props: IconProps) {
  return (
    <SvgBase {...props} className={props.className ? `ui-spinner ${props.className}` : 'ui-spinner'}>
      <circle cx="10" cy="10" r="7" strokeOpacity={0.25} />
      <path d="M10 3a7 7 0 0 1 7 7" />
    </SvgBase>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path d="M10 4.5v11M4.5 10h11" />
    </SvgBase>
  );
}

export function SearchIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <circle cx="8.8" cy="8.8" r="5.3" />
      <path d="m12.8 12.8 4 4" />
    </SvgBase>
  );
}

export function FilterIcon(props: IconProps) {
  return (
    <SvgBase {...props}>
      <path d="M3 5h14M5.8 10h8.4M8.5 15h3" />
    </SvgBase>
  );
}
