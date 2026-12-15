import { EarningsCalculator } from './sections/earnings-calculator';
import { FanToCast } from './sections/fan-to-cast';
import { FansLoveIt } from './sections/fans-love-it';
import { Features } from './sections/features';
import { FinalCta } from './sections/final-cta';
import { Hero } from './sections/hero';
import { HowItWorks } from './sections/how-it-works';
import { LessAdmin } from './sections/less-admin';
import { MadeForCreators } from './sections/made-for-creators';
import { MysteryGifting } from './sections/mystery-gifting';
import { Pricing } from './sections/pricing';
import { Roles } from './sections/roles';
import { Trust } from './sections/trust';
import { SiteFooter } from './site-footer';
import { SiteHeader } from './site-header';

/** W01: the public GuestRole.com homepage (Figma node 54:7249). Static, no API calls. */
export function HomePage() {
  return (
    <>
      <SiteHeader />
      <main>
        <Hero />
        <FanToCast />
        <Roles />
        <EarningsCalculator />
        <HowItWorks />
        <FansLoveIt />
        <MysteryGifting />
        <LessAdmin />
        <Features />
        <Trust />
        <Pricing />
        <MadeForCreators />
        <FinalCta />
      </main>
      <SiteFooter />
    </>
  );
}
