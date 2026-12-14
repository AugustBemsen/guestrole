import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Img,
  Link,
  Preview,
  Section,
  Text,
} from '@react-email/components';
import { createContext, type ReactNode, useContext } from 'react';

/** Send-time settings every template's footer reads (renderEmail provides them). */
export interface EmailEnvironment {
  /** SUPPORT_EMAIL (GR-33): every email tells the reader where to write. */
  supportEmail?: string;
}
export const EmailEnvironmentContext = createContext<EmailEnvironment>({});

/** Creator identity shown in the header of project-related emails. */
export interface EmailBrand {
  creatorName?: string;
  /** Project artwork. Must be a public or short-lived signed URL, never a raw object key. */
  artworkUrl?: string;
}

export interface EmailAction {
  label: string;
  url: string;
}

const styles = {
  body: { backgroundColor: '#f6f6f6', fontFamily: 'Helvetica, Arial, sans-serif', margin: 0 },
  container: {
    backgroundColor: '#ffffff',
    margin: '24px auto',
    maxWidth: '560px',
    padding: '32px',
  },
  brand: {
    color: '#111111',
    fontSize: '14px',
    fontWeight: 700,
    letterSpacing: '0.08em',
    margin: 0,
  },
  creator: { color: '#666666', fontSize: '13px', margin: '4px 0 0' },
  heading: { color: '#111111', fontSize: '22px', lineHeight: '30px', margin: '24px 0 12px' },
  text: { color: '#333333', fontSize: '15px', lineHeight: '24px', margin: '0 0 16px' },
  button: {
    backgroundColor: '#111111',
    borderRadius: '6px',
    color: '#ffffff',
    display: 'inline-block',
    fontSize: '15px',
    fontWeight: 600,
    padding: '12px 20px',
    textDecoration: 'none',
  },
  quote: {
    borderLeft: '3px solid #dddddd',
    color: '#333333',
    fontSize: '15px',
    paddingLeft: '12px',
  },
  footer: { color: '#999999', fontSize: '12px', lineHeight: '18px', margin: 0 },
  artwork: { borderRadius: '6px', marginTop: '16px', maxWidth: '100%' },
} as const;

export { styles };

interface BaseLayoutProps {
  preview: string;
  heading: string;
  brand?: EmailBrand;
  children: ReactNode;
}

/** Shared shell: GuestRole wordmark, optional creator and artwork header, footer. */
export function BaseLayout({ preview, heading, brand, children }: BaseLayoutProps) {
  return (
    <Html lang="en">
      <Head />
      <Preview>{preview}</Preview>
      <Body style={styles.body}>
        <Container style={styles.container}>
          <Text style={styles.brand}>GUESTROLE</Text>
          {brand?.creatorName && <Text style={styles.creator}>with {brand.creatorName}</Text>}
          {brand?.artworkUrl && (
            <Img src={brand.artworkUrl} alt="" width="496" style={styles.artwork} />
          )}
          <Heading as="h1" style={styles.heading}>
            {heading}
          </Heading>
          {children}
          <Hr />
          <Text style={styles.footer}>
            You are receiving this email because of activity on GuestRole. Links in this email
            expire and only work for you.
          </Text>
          <SupportLine />
        </Container>
      </Body>
    </Html>
  );
}

function SupportLine() {
  const { supportEmail } = useContext(EmailEnvironmentContext);
  if (!supportEmail) return null;
  return (
    <Text style={styles.footer}>
      Questions? Write to <Link href={`mailto:${supportEmail}`}>{supportEmail}</Link> or reply to
      this email.
    </Text>
  );
}

/** Plain transactional layout: heading and paragraphs, no button. */
export function TransactionalLayout(props: BaseLayoutProps) {
  return <BaseLayout {...props} />;
}

/** One primary button under the copy. */
export function ActionLayout({
  action,
  children,
  ...rest
}: BaseLayoutProps & { action: EmailAction }) {
  return (
    <BaseLayout {...rest}>
      {children}
      <Section style={{ margin: '24px 0' }}>
        <Button href={action.url} style={styles.button}>
          {action.label}
        </Button>
      </Section>
    </BaseLayout>
  );
}

/**
 * A creator's message to the cast, with an optional secure (expiring) media
 * link. Media is linked, never attached.
 */
export function UpdateLayout({
  message,
  media,
  children,
  ...rest
}: BaseLayoutProps & { message: string; media?: EmailAction }) {
  return (
    <BaseLayout {...rest}>
      {children}
      <Text style={styles.quote}>{message}</Text>
      {media && (
        <Section style={{ margin: '24px 0' }}>
          <Button href={media.url} style={styles.button}>
            {media.label}
          </Button>
        </Section>
      )}
    </BaseLayout>
  );
}

export function P({ children }: { children: ReactNode }) {
  return <Text style={styles.text}>{children}</Text>;
}
