import { ButtonLink } from '@guestrole/ui';
import { COMMISSION_PERCENT } from '../earnings';
import { HOME_LINKS } from '../../../app/public/links';

// TODO(design asset): the Figma band has a 50% "studio" photo behind the text. It
// could not be exported (Figma limits); the band is plain black until it is added.
export function FinalCta() {
  return (
    <section className="bg-surface-black text-surface">
      <div className="mx-auto flex max-w-[896px] flex-col items-center gap-4 px-4 py-12 text-center">
        <h2 className="text-title">Ready to cast your fans?</h2>
        <p className="text-body text-surface/80">
          Give fans a screen debut. Give your creativity a new income stream.
        </p>
        <ButtonLink href={HOME_LINKS.signUp} variant="secondary" className="px-6">
          Start Casting for Free
        </ButtonLink>
        <p className="text-label text-surface/75">
          Free to start. {COMMISSION_PERCENT}% commission + payment processing fees.
        </p>
        <p className="pt-2 text-subheading">Sell roles. Cast fans. Make money.</p>
      </div>
    </section>
  );
}
