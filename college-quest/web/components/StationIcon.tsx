import { FlaskConical, Sparkles, Star, UsersRound, Megaphone, Code2, Gift, MapPin, ExternalLink } from 'lucide-react';

interface StationIconProps {
  icon: string;
  size?: number;
}

/** Иконки пяти этапов; для соцсетей — фирменные текстовые знаки. */
export function StationIcon({ icon, size = 22 }: StationIconProps) {
  if (icon === 'vk') return <span className="social-mark social-mark--vk" aria-hidden="true">VK</span>;
  if (icon === 'max') return <span className="social-mark social-mark--max" aria-hidden="true">MAX</span>;
  const props = { size, strokeWidth: 1.8, 'aria-hidden': true as const };
  if (icon === 'sparkles') return <Sparkles {...props} />;
  if (icon === 'flask') return <FlaskConical {...props} />;
  if (icon === 'users') return <UsersRound {...props} />;
  if (icon === 'megaphone') return <Megaphone {...props} />;
  if (icon === 'code') return <Code2 {...props} />;
  if (icon === 'gift') return <Gift {...props} />;
  if (icon === 'pin') return <MapPin {...props} />;
  if (icon === 'external') return <ExternalLink {...props} />;
  if (icon === 'star') return <Star {...props} />;
  return <Star {...props} />;
}
