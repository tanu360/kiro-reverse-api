import {
  ArchiveIcon,
  CheckIcon,
  ChevronDownIcon,
  CircleArrowUp02Icon,
  CircleXIcon,
  Clock01Icon,
  Copy01Icon,
  EllipsisVerticalIcon,
  ExternalLinkIcon,
  EyeIcon,
  EyeOffIcon,
  Globe02Icon,
  InfoIcon,
  LanguagesIcon,
  LayoutDashboardIcon,
  LogInIcon,
  LogOutIcon,
  Moon02Icon,
  PlugIcon,
  PlusIcon,
  RefreshCwIcon,
  Sun03Icon,
  UserRoundIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  type ComponentProps,
  type ForwardRefExoticComponent,
  type RefAttributes,
  useState,
} from "react";
import { ChevronDownIcon as ChevronDownMotion } from "@/components/animated-icons/chevron-down";
import { CircleXIcon as CircleXMotion } from "@/components/animated-icons/circle-x";
import { Clock01Icon as Clock01Motion } from "@/components/animated-icons/clock-01";
import { Copy01Icon as Copy01Motion } from "@/components/animated-icons/copy-01";
import { DashboardSquare01Icon as DashboardMotion } from "@/components/animated-icons/dashboard-square-01";
import { ExternalLinkIcon as ExternalLinkMotion } from "@/components/animated-icons/external-link";
import { EyeIcon as EyeMotion } from "@/components/animated-icons/eye";
import { EyeOffIcon as EyeOffMotion } from "@/components/animated-icons/eye-off";
import { InformationCircleIcon as InfoMotion } from "@/components/animated-icons/information-circle";
import { Login01Icon as LoginMotion } from "@/components/animated-icons/login-01";
import { Logout01Icon as LogoutMotion } from "@/components/animated-icons/logout-01";
import { MoreVerticalIcon as MoreVerticalMotion } from "@/components/animated-icons/more-vertical";
import { PlusSignIcon as PlusMotion } from "@/components/animated-icons/plus-sign";
import { RefreshIcon as RefreshMotion } from "@/components/animated-icons/refresh";
import { Sun03Icon as Sun03Motion } from "@/components/animated-icons/sun-03";
import { Tick02Icon as TickMotion } from "@/components/animated-icons/tick-02";
import { UserIcon as UserMotion } from "@/components/animated-icons/user";
import type { AnimatedIconHandle, AnimatedIconProps } from "@/lib/use-icon-animation";
import { cn, omit } from "@/lib/utils";
import "./animated-icon.css";

type MotionIcon = ForwardRefExoticComponent<AnimatedIconProps & RefAttributes<AnimatedIconHandle>>;

const MOTION_ICONS = new Map<IconSvgElement, MotionIcon>([
  [ChevronDownIcon, ChevronDownMotion],
  [CircleXIcon, CircleXMotion],
  [Clock01Icon, Clock01Motion],
  [Copy01Icon, Copy01Motion],
  [LayoutDashboardIcon, DashboardMotion],
  [ExternalLinkIcon, ExternalLinkMotion],
  [EyeIcon, EyeMotion],
  [EyeOffIcon, EyeOffMotion],
  [InfoIcon, InfoMotion],
  [LogInIcon, LoginMotion],
  [LogOutIcon, LogoutMotion],
  [EllipsisVerticalIcon, MoreVerticalMotion],
  [PlusIcon, PlusMotion],
  [RefreshCwIcon, RefreshMotion],
  [Sun03Icon, Sun03Motion],
  [CheckIcon, TickMotion],
  [UserRoundIcon, UserMotion],
]);

type CssMotion = "lift" | "turn" | "tilt";
const CSS_MOTIONS = new Map<IconSvgElement, CssMotion>([
  [ArchiveIcon, "lift"],
  [CircleArrowUp02Icon, "lift"],
  [Globe02Icon, "turn"],
  [LanguagesIcon, "tilt"],
  [Moon02Icon, "tilt"],
  [PlugIcon, "tilt"],
]);

type Props = ComponentProps<typeof HugeiconsIcon> & {
  playOnMount?: boolean;
  playOnSwap?: boolean;
};

function MotionGlyph({ glyph: Glyph, ...props }: AnimatedIconProps & { glyph: MotionIcon }) {
  return <Glyph {...props} />;
}

export function AnimatedIcon({
  icon,
  className,
  playOnMount = false,
  playOnSwap = true,
  ...props
}: Props) {
  const [shown, setShown] = useState({ icon, swapped: false });
  if (icon !== shown.icon) setShown({ icon, swapped: true });

  const glyph = MOTION_ICONS.get(icon);
  if (!glyph) {
    return (
      <HugeiconsIcon
        {...props}
        icon={icon}
        className={cn("animated-icon", className)}
        data-icon-motion={CSS_MOTIONS.get(icon) ?? "lift"}
      />
    );
  }
  const { size = 24, ...svgProps } = omit(
    props,
    "altIcon",
    "showAlt",
    "strokeWidth",
    "absoluteStrokeWidth",
    "color",
    "ref",
  );
  return (
    <MotionGlyph
      {...svgProps}
      glyph={glyph}
      className={className}
      playOnMount={playOnMount || (playOnSwap && shown.swapped)}
      size={Number(size)}
    />
  );
}
