'use client';

import { Empty } from 'antd';
import type { ReactNode } from 'react';

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <Empty
      description={
        <span>
          {title}
          {description ? (
            <>
              <br />
              {description}
            </>
          ) : null}
        </span>
      }
    >
      {action}
    </Empty>
  );
}
