import React, { Suspense, createContext, lazy, useContext } from 'react'
import { useEntityModal } from '../../context/ModalStackContext'
import { ErrorBoundary } from '../ErrorBoundary'

const CharacterModal = lazy(() =>
  import('./CharacterModal').then((m) => ({ default: m.CharacterModal }))
)
const PersonModal = lazy(() =>
  import('./PersonModal').then((m) => ({ default: m.PersonModal }))
)
const UserModal = lazy(() =>
  import('./UserModal').then((m) => ({ default: m.UserModal }))
)
const ClubModal = lazy(() =>
  import('./ClubModal').then((m) => ({ default: m.ClubModal }))
)
const TopicReaderModal = lazy(() =>
  import('./TopicReaderModal').then((m) => ({ default: m.TopicReaderModal }))
)

const EntityFooterContext = createContext<React.ReactNode>(null)

export function useEntityFooter(): React.ReactNode {
  return useContext(EntityFooterContext)
}

interface EntityModalHostProps {
  footer?: React.ReactNode
}

export function EntityModalHost({ footer }: EntityModalHostProps) {
  const { current, closeAll } = useEntityModal()
  if (!current) return null

  const wrappedFooter = footer ? (
    <div
      onClick={(e) => {
        const target = e.target as HTMLElement | null
        if (target?.closest('button, a')) {
          closeAll()
        }
      }}
    >
      {footer}
    </div>
  ) : null

  return (
    <EntityFooterContext.Provider value={wrappedFooter}>
      <Suspense fallback={null}>
        <ErrorBoundary>
          {current.type === 'character' && (
            <CharacterModal characterId={current.id} />
          )}
          {current.type === 'person' && <PersonModal personId={current.id} />}
          {current.type === 'user' && <UserModal userId={current.id} />}
          {current.type === 'club' && <ClubModal clubId={current.id} />}
          {current.type === 'topic' && (
            <TopicReaderModal topicId={current.id} badgeLabel={current.badge} />
          )}
        </ErrorBoundary>
      </Suspense>
    </EntityFooterContext.Provider>
  )
}
