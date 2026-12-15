import { Card, cn, Icon, Pill, Section, StatusBadge, Tag } from '@guestrole/ui';
import type { ReactNode } from 'react';

function Feature({
  title,
  text,
  action,
  preview,
  previewFirst = false,
}: {
  title: string;
  text: string;
  action: ReactNode;
  preview: ReactNode;
  previewFirst?: boolean;
}) {
  return (
    <div className="grid items-center gap-5 md:grid-cols-2">
      <div className={cn('flex flex-col gap-2', previewFirst && 'md:order-2')}>
        <h3 className="text-heading">{title}</h3>
        <p className="text-body text-ink-muted">{text}</p>
        {action}
      </div>
      <Card tone="muted" radius="panel" className="flex flex-col gap-2 p-4" aria-hidden="true">
        {preview}
      </Card>
    </div>
  );
}

const Row = ({ children, className }: { children: ReactNode; className?: string }) => (
  <Card radius="control" className={cn('flex items-center justify-between gap-3 p-3', className)}>
    {children}
  </Card>
);

export function Features() {
  return (
    <Section className="flex flex-col gap-8">
      <h2 className="text-title">Everything you need. Nothing you don&apos;t.</h2>
      <Feature
        title="Your cast. All in one place."
        text="Photos and recordings, sorted by role. Download one file or your whole cast."
        action={
          <Pill>
            <Icon name="download" size={14} />
            Download All Materials
          </Pill>
        }
        preview={
          <>
            <Card radius="control" className="flex flex-col gap-1 p-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-subheading">The Dinner Guest · #1</span>
                <StatusBadge>Photo received</StatusBadge>
              </div>
              <Tag className="mt-1">Front-Facing</Tag>
            </Card>
            <Row>
              <span className="text-subheading">Featured Dancer · #1</span>
              <StatusBadge>Submitted</StatusBadge>
            </Row>
          </>
        }
      />
      <Feature
        previewFirst
        title="Need a better photo?"
        text="Request a replacement. We email a secure upload link."
        action={<Pill>Send Request</Pill>}
        preview={
          <Card radius="control" className="flex flex-col gap-1 p-3">
            <span className="text-label">Request Replacement Material</span>
            <span className="text-small text-ink-muted">Front-Facing Photo in even lighting</span>
          </Card>
        }
      />
      <Feature
        title="Keep the excitement alive."
        text="Share messages, images or clips with all or selected cast members. Always private, by email."
        action={<Pill>All Cast Members / Selected Cast Members</Pill>}
        preview={
          <Row>
            <span className="text-label">Private Cast Update</span>
            <span className="text-micro text-ink-muted">Email only</span>
          </Row>
        }
      />
      <Feature
        previewFirst
        title="Your release. Our announcement."
        text="Add your video link. We'll email your cast."
        action={<Pill tone="inverse">Release Video</Pill>}
        preview={
          <Row>
            <span className="text-label">Video Release Email Ready</span>
            <Pill tone="inverse" size="xs">
              Watch Video
            </Pill>
          </Row>
        }
      />
    </Section>
  );
}
