import { ButtonLink, Section, SectionIntro } from '@guestrole/ui';
import alienTourist from '../assets/role-alien-tourist.jpg';
import candidate from '../assets/role-candidate.jpg';
import dinnerGuest from '../assets/role-dinner-guest.jpg';
import featuredDancer from '../assets/role-featured-dancer.jpg';
import { HOME_LINKS } from '../../../app/public/links';

const ROLES = [
  { src: alienTourist, name: 'Alien Tourist', price: '$25', meta: 'Background · No Speaking' },
  { src: dinnerGuest, name: 'The Dinner Guest', price: '$60', meta: 'Cameo · No Speaking' },
  { src: featuredDancer, name: 'Featured Dancer', price: '$120', meta: 'Feature · Speaking' },
  { src: candidate, name: 'Captain Crook', price: '$180', meta: 'Lead · Speaking' },
];

export function Roles() {
  return (
    <Section className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionIntro
          title="Your video. Your rules."
          lead="Create your own roles. Set your own prices."
        />
        <ButtonLink href={HOME_LINKS.signUp}>Create a Casting Call</ButtonLink>
      </div>
      <ul className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {ROLES.map((role) => (
          <li key={role.name} className="flex flex-col gap-3">
            <div className="aspect-square overflow-hidden rounded-card bg-surface-muted">
              <img src={role.src} alt="" className="size-full object-cover" />
            </div>
            <p className="flex items-baseline justify-between gap-2 text-subheading">
              <span>{role.name}</span>
              <span>{role.price}</span>
            </p>
            <p className="text-small text-ink-muted">{role.meta}</p>
          </li>
        ))}
      </ul>
      <p className="text-small text-ink-muted">
        You create the role, price, spots and what’s needed.
      </p>
    </Section>
  );
}
