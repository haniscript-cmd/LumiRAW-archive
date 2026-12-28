import React from 'react';
import {
  LUMI_FRAMED_PATH,
  LUMI_FRAMED_TRANSFORM,
  LUMI_FRAMED_VIEWBOX,
  LUMI_UNFRAMED_PATH,
  LUMI_UNFRAMED_TRANSFORM,
  LUMI_UNFRAMED_VIEWBOX,
} from '../utils/brandLogoData';

interface LumiLogoProps {
  className?: string;
  framed?: boolean;
  title?: string;
}

export const LumiLogo: React.FC<LumiLogoProps> = ({
  className = 'w-5 h-6 shrink-0',
  framed = false,
  title,
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox={framed ? LUMI_FRAMED_VIEWBOX : LUMI_UNFRAMED_VIEWBOX}
    className={className}
    fill="currentColor"
    role={title ? 'img' : undefined}
    aria-label={title}
    aria-hidden={title ? undefined : true}
  >
    <path
      fillRule="evenodd"
      transform={framed ? LUMI_FRAMED_TRANSFORM : LUMI_UNFRAMED_TRANSFORM}
      d={framed ? LUMI_FRAMED_PATH : LUMI_UNFRAMED_PATH}
    />
  </svg>
);
