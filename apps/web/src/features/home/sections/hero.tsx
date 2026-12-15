import { ButtonLink, Icon, Section } from '@guestrole/ui';
import alienTourist from '../assets/role-alien-tourist.jpg';
import candidate from '../assets/role-candidate.jpg';
import dinnerGuest from '../assets/role-dinner-guest.jpg';
import featuredDancer from '../assets/role-featured-dancer.jpg';
import kingMalcolm from '../assets/role-king-malcolm.jpg';
import { COMMISSION_PERCENT } from '../earnings';
import { HOME_LINKS } from '../../../app/public/links';
import { RoleImage } from './role-image';

export function Hero() {
  return (
    <Section className="grid items-center gap-8 md:grid-cols-12">
      <div className="flex flex-col gap-4 md:col-span-6">
        <h1 className="text-title">Sell roles. Cast fans. Make money.</h1>
        <p className="max-w-[622px] text-body text-ink-muted">
          GuestRole is built for AI video creators to earn more and give their fans the
          unforgettable experience of being in the video.
        </p>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <ButtonLink href={HOME_LINKS.signUp}>
            Start Casting for Free
            <Icon name="arrow_forward" size={16} />
          </ButtonLink>
          <ButtonLink href={HOME_LINKS.howItWorks} variant="outline">
            See How It Works
          </ButtonLink>
        </div>
        <ul className="flex flex-wrap gap-x-6 gap-y-2 pb-4 text-label text-ink-muted">
          <li className="flex items-center gap-1">
            <Icon name="check_circle" size={14} className="text-ink" />
            Free to start.
          </li>
          <li className="flex items-center gap-1">
            <Icon name="check_circle" size={14} className="text-ink" />
            {COMMISSION_PERCENT}% commission + payment processing fees.
          </li>
        </ul>
      </div>

      <div className="flex flex-col gap-3 md:col-span-6">
        <div className="grid grid-cols-2 gap-3">
          <RoleImage
            src={dinnerGuest}
            alt="The Dinner Guest role for an AI series"
            name="Dinner Guest"
            price="$75"
          />
          <RoleImage
            src={featuredDancer}
            alt="Featured Dancer role for an AI music video"
            name="Featured Dancer"
            price="$120"
          />
          <RoleImage
            src={alienTourist}
            alt="Alien Tourist role for an AI comedy sketch"
            name="Alien Tourist"
            price="$45"
            className="self-center"
          />
          <div className="flex flex-col gap-3">
            <RoleImage
              src={candidate}
              alt="The Candidate role for an AI short film"
              name="The Candidate"
              price="$95"
              compact
            />
            <RoleImage
              src={kingMalcolm}
              alt="King Malcolm role for an AI music video"
              name="King Malcolm"
              price="$150"
              compact
            />
          </div>
        </div>
        <div className="flex gap-2 text-label">
          <p className="flex flex-1 items-center gap-1 rounded-control bg-surface-muted px-3 py-2">
            <Icon name="notifications_active" size={14} className="text-success" />
            Featured Dancer sold — $120
          </p>
          <p className="flex flex-1 items-center justify-between rounded-control bg-surface-inverse px-3 py-2 text-surface">
            $500 in role sales
            <span className="text-micro text-surface/70">Example</span>
          </p>
        </div>
        <p className="text-label text-ink-muted">Example prices and sales. Not actual earnings.</p>
      </div>
    </Section>
  );
}
