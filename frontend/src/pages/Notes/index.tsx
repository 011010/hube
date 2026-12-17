import { useState, useMemo, useCallback, useEffect } from 'react'
import { Plus, Trash2, Folder, Sparkles, Search, X, FileText, Network, PanelLeft, Settings2, Link2 } from 'lucide-react'
import {
  useNotes, useNote, useCreateNote, useUpdateNote, useDeleteNote,
  useFolders, useCreateFolder, useDeleteFolder, useSearchNotes, useSemanticSearch,
  useSetNoteProperties,
} from '../../hooks/useNotes'
import { useNoteViews, type NoteView } from '../../hooks/useNoteViews'
import { useViewPreference } from '../../hooks/useViewPreference'
import { useStatusKanbanMove } from '../../hooks/useStatusKanbanMove'
import { blocksToText } from '../../utils/blocks'
import { applyNoteView, groupNotes, knownPropertyKeys, MAX_NOTE_VIEWS } from '../../utils/noteViews'
import { statusLabel, statusVariant } from '../../utils/note'
import { EmptyState } from '../../components/molecules/EmptyState'
import { PageHeader } from '../../components/molecules/PageHeader'
import { ErrorState } from '../../components/molecules/ErrorState'
import { ViewToggle } from '../../components/molecules/ViewToggle'
import { FIELD_CLASS, LABEL_CLASS } from '../../components/molecules/fieldStyles'
import { KanbanBoard } from '../../components/organisms/KanbanBoard'
import { DataTable } from '../../components/organisms/DataTable'
import { GraphView } from '../../components/organisms/GraphView'
import { NoteEditorPanel } from '../../components/organisms/NoteEditorPanel'
import { NoteViewEditor } from '../../components/organisms/NoteViewEditor'
import { ClipUrlModal } from '../../components/organisms/ClipUrlModal'
import { Button } from '../../components/atoms/Button'
import { Badge } from '../../components/atoms/Badge'
import { IconButton } from '../../components/atoms/IconButton'
import type { Note, NoteStatus } from '../../types'

type MainTab = 'editor' | 'graph'

const VALID_STATUSES: NoteStatus[] = ['draft', 'in_progress', 'published']

function noteSaveError(err: unknown): string | null {
  if (!err) return null
  const e = err as { response?: { data?: { error?: string } }; message?: string }
  return e.response?.data?.error ?? e.message ?? 'Save failed'
}

export function NotesPage() {
  const [selectedFolder, setSelectedFolder] = useState<string | undefined>(undefined)
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [semanticMode, setSemanticMode] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')
  const [showNewFolder, setShowNewFolder] = useState(false)
  const [view, setView] = useViewPreference('notes_view')
  const [mainTab, setMainTab] = useState<MainTab>('editor')
  const [panelOpen, setPanelOpen] = useState(false)
  const [clipOpen, setClipOpen] = useState(false)
  const { views, saveView, deleteView, saveError: viewSaveError } = useNoteViews()
  const [activeViewId, setActiveViewId] = useState<string | null>(null)
  // undefined = editor closed, null = brand-new view, a view = editing it.
  const [editingView, setEditingView] = useState<NoteView | null | undefined>(undefined)

  // Derived on purpose: a deleted view (this tab or another) simply stops
  // resolving, which falls back to "All notes" everywhere it is used, so no
  // state-reset effect is needed.
  const activeView = views.find((v) => v.id === activeViewId) ?? null
  // The editor modal is open (null = a brand-new view being created).
  const editing = editingView !== undefined

  const { data: folders = [] } = useFolders()
  // A saved view drives its own scope: all notes, with the view's own folder
  // filter applied inside applyNoteView. Browsing without a view keeps the
  // folder tree as the scope, exactly as before.
  const { data: notes = [], isLoading, isError, error, refetch } = useNotes(activeView ? undefined : selectedFolder)
  // The editor's key/sort/group lists must cover all notes, not the browsed
  // folder. Gated so it only fetches while the editor is open on a new view;
  // dedupes with `notes` whenever a view is active (same ['notes','all'] key).
  const { data: allNotes = [] } = useNotes(undefined, editing && !activeView)
  const knownNotes = activeView ? notes : editing ? allNotes : notes
  const { data: searchResults } = useSearchNotes(semanticMode ? '' : search)
  const { data: semanticResults } = useSemanticSearch(semanticMode ? search : '')
  const createNote = useCreateNote()
  const updateNote = useUpdateNote()
  const deleteNote = useDeleteNote()
  const setProperties = useSetNoteProperties()
  const createFolder = useCreateFolder()
  const deleteFolder = useDeleteFolder()
  const saveError = noteSaveError(setProperties.error) ?? noteSaveError(updateNote.error)
  const saving = updateNote.isPending || setProperties.isPending

  const resetUpdateNote = updateNote.reset
  const resetSetProperties = setProperties.reset

  // A new selection starts clean; closing the panel (null) keeps a failed
  // unmount flush visible in the page-level alert.
  useEffect(() => {
    if (selectedNoteId) {
      resetUpdateNote()
      resetSetProperties()
    }
  }, [selectedNoteId, resetUpdateNote, resetSetProperties])

  // Property keys over the notes the editor can see (see knownNotes above);
  // the op list in the view editor follows each key's dominant type.
  const knownKeys = useMemo(() => knownPropertyKeys(knownNotes), [knownNotes])

  const displayNotes = useMemo(() => {
    const base = search.length > 1
      ? semanticMode
        ? (semanticResults ?? []).map((r) => r.note)
        : (searchResults ?? [])
      : notes
    // With a view active, `notes` is already the full library and the view's
    // own filters and sort (including its folder filter) apply here; without
    // one, the folder or search list passes through untouched.
    return applyNoteView(base, activeView)
  }, [search, semanticMode, semanticResults, searchResults, notes, activeView])

  // Grouped sections are a saved table view's rendering concern only. The
  // engine never emits an empty group, so search filtering just makes
  // sections disappear instead of leaving empty skeletons behind.
  const groups = useMemo(
    () =>
      activeView?.layout === 'table' && activeView.groupBy
        ? groupNotes(displayNotes, activeView.groupBy)
        : null,
    [displayNotes, activeView],
  )

  // Prefer the list entry so edits render without waiting for a refetch, and
  // fall back to a direct fetch for notes outside the current list (active
  // search, another folder, or a note that was just created).
  const { data: fetchedNote } = useNote(selectedNoteId)
  const selectedNote = useMemo(
    () =>
      displayNotes.find((n) => n.id === selectedNoteId) ??
      (fetchedNote?.id === selectedNoteId ? fetchedNote : null),
    [displayNotes, selectedNoteId, fetchedNote],
  )
  const showEditor = mainTab === 'editor' && selectedNote !== null

  const handleNewFolder = (e: React.FormEvent) => {
    e.preventDefault()
    if (!newFolderName.trim()) return
    createFolder.mutate(
      { name: newFolderName.trim() },
      {
        onSuccess: () => {
          setNewFolderName('')
          setShowNewFolder(false)
        },
      },
    )
  }

  const handleNewNote = () => {
    createNote.mutate(
      {
        title: 'Untitled',
        blocks: '',
        status: 'draft',
        tags: [],
        folder_id: selectedFolder ?? null,
      },
      { onSuccess: (note) => setSelectedNoteId(note.id) },
    )
  }

  const handleDelete = useCallback(
    (id: string) => {
      deleteNote.mutate(id)
      setSelectedNoteId((current) => (current === id ? null : current))
    },
    [deleteNote],
  )

  const handleMove = useStatusKanbanMove(displayNotes, VALID_STATUSES, (id, data) => updateNote.mutate({ id, data }))

  const columns = useMemo(
    () => [
      { id: 'draft', title: 'Draft', items: displayNotes.filter((n) => n.status === 'draft') },
      { id: 'in_progress', title: 'In Progress', items: displayNotes.filter((n) => n.status === 'in_progress') },
      { id: 'published', title: 'Published', items: displayNotes.filter((n) => n.status === 'published') },
    ],
    [displayNotes],
  )

  const renderCard = useCallback(
    (note: Note) => {
      const preview = note.blocks.trim() ? blocksToText(note.blocks) : note.content
      return (
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-2">
            <button
              type="button"
              onClick={() => setSelectedNoteId(note.id)}
              className={`text-left text-sm font-medium line-clamp-2 transition-colors ${
                note.id === selectedNoteId
                  ? 'text-accent'
                  : 'text-text-secondary hover:text-text-primary'
              }`}
            >
              {note.title || 'Untitled'}
            </button>
            <button
              type="button"
              onClick={() => handleDelete(note.id)}
              className="text-text-muted hover:text-red-400 transition-colors opacity-0 group-hover:opacity-100 focus-visible:opacity-100 shrink-0"
              aria-label="Delete note"
            >
              <Trash2 size={14} />
            </button>
          </div>
          {/* Same rule as the table: next to the editor, only the name fits. */}
          {!showEditor && preview && (
            <p className="text-xs text-text-muted line-clamp-2">{preview}</p>
          )}
          {!showEditor && note.tags.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              {note.tags.map((tag) => (
                <span key={tag} className="text-xs text-text-muted bg-surface-elevated rounded px-1.5 py-0.5">
                  {tag}
                </span>
              ))}
            </div>
          )}
        </div>
      )
    },
    [handleDelete, selectedNoteId, showEditor],
  )

  const tableColumns = useMemo(() => {
    const titleColumn = {
      key: 'title',
      header: 'Title',
      render: (note: Note) => (
        <button
          type="button"
          onClick={() => setSelectedNoteId(note.id)}
          className={`text-left text-sm font-medium transition-colors break-words ${
            note.id === selectedNoteId
              ? 'text-accent'
              : 'text-text-secondary hover:text-text-primary'
          }`}
        >
          {note.title || 'Untitled'}
        </button>
      ),
    }

    // Alongside the editor the list is a narrow companion: any column past
    // the name is unreadable in the width that is left.
    if (showEditor) return [titleColumn]

    return [
      titleColumn,
      {
        key: 'status',
        header: 'Status',
        sortable: true,
        sortValue: (note: Note) => note.status,
        render: (note: Note) => (
          <Badge label={statusLabel(note.status)} variant={statusVariant(note.status)} />
        ),
      },
      {
        key: 'tags',
        header: 'Tags',
        render: (note: Note) => (
          <span className="text-text-secondary">{note.tags.length > 0 ? note.tags.join(', ') : '-'}</span>
        ),
      },
      {
        key: 'updated_at',
        header: 'Updated',
        sortable: true,
        sortValue: (note: Note) => note.updated_at,
        render: (note: Note) => (
          <span className="text-text-secondary">{note.updated_at.slice(0, 10)}</span>
        ),
      },
      {
        key: 'actions',
        header: '',
        render: (note: Note) => (
          <button
            type="button"
            onClick={() => handleDelete(note.id)}
            className="text-text-muted hover:text-red-400 transition-colors opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
            aria-label="Delete note"
          >
            <Trash2 size={14} />
          </button>
        ),
      },
    ]
  }, [handleDelete, selectedNoteId, showEditor])

  const folderLabel = selectedFolder ? folders.find((f) => f.id === selectedFolder)?.name : 'All notes'
  // Where a clipped note lands: the folder currently browsed in the sidebar.
  const selectedFolderName = selectedFolder ? folders.find((f) => f.id === selectedFolder)?.name : undefined
  const headerTitle = search
    ? `Results for "${search}"`
    : activeView
      ? activeView.name
      : folderLabel ?? 'All notes'
  // A saved view owns its layout (kanban groups by status); the manual toggle
  // only decides while browsing "All notes".
  const layout = activeView ? activeView.layout : view

  return (
    <div className="flex h-full overflow-hidden">
      {/* Notes panel backdrop (mobile only) */}
      {panelOpen && (
        <div
          className="fixed inset-0 z-20 bg-black/50 md:hidden"
          onClick={() => setPanelOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Folders panel */}
      <aside
        className={`fixed inset-y-0 left-0 z-30 w-56 shrink-0 bg-surface-base border-r border-border flex flex-col transition-transform duration-200 ease-out md:static md:z-auto md:translate-x-0 ${
          panelOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="p-3 border-b border-border flex items-center justify-between">
          <span className="text-xs font-semibold text-text-muted">Notes</span>
          <button
            onClick={handleNewNote}
            className="p-2 -m-2 text-text-muted hover:text-accent transition-colors"
            title="New note"
          >
            <Plus size={16} />
          </button>
        </div>

        {/* Search */}
        <div className="px-3 py-2 border-b border-border space-y-1.5">
          <div className="relative">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search notes"
              placeholder={semanticMode ? 'Semantic search…' : 'Search…'}
              className="w-full bg-surface-elevated border border-border rounded-md pl-8 pr-2 py-1.5 text-xs text-text-primary placeholder-text-muted focus:outline-none focus:border-accent transition-colors"
            />
          </div>
          <button
            onClick={() => setSemanticMode((m) => !m)}
            className={`flex items-center gap-1.5 text-xs px-2 py-1 rounded transition-colors ${
              semanticMode
                ? 'bg-accent/10 text-accent'
                : 'text-text-muted hover:text-text-secondary'
            }`}
          >
            <Sparkles size={12} />
            Semantic
          </button>
        </div>

        {/* All notes */}
        <button
          onClick={() => {
            setSelectedFolder(undefined)
            setSearch('')
            setActiveViewId(null)
            setPanelOpen(false)
          }}
          className={`text-left px-3 py-2 text-sm transition-colors ${
            selectedFolder === undefined && !search
              ? 'text-text-primary bg-surface-elevated'
              : 'text-text-muted hover:text-text-secondary'
          }`}
        >
          All notes
        </button>

        {/* Folders */}
        <div className="flex-1 overflow-y-auto">
          <div className="px-3 py-1 flex items-center justify-between">
            <span className="text-xs text-text-muted">Folders</span>
            <button
              onClick={() => setShowNewFolder((v) => !v)}
              className="p-2 -m-2 text-text-muted hover:text-text-secondary transition-colors"
            >
              <Plus size={14} />
            </button>
          </div>

          {showNewFolder && (
            <form onSubmit={handleNewFolder} className="px-3 pb-2">
              <input
                autoFocus
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                aria-label="Folder name"
                placeholder="Folder name"
                className="w-full bg-surface-elevated border border-border rounded px-2 py-1.5 text-xs text-text-primary placeholder-text-muted focus:outline-none focus:border-accent transition-colors"
              />
            </form>
          )}

          {folders.map((f) => (
            <div key={f.id} className="group flex items-center">
              <button
                onClick={() => {
                  setSelectedFolder(f.id)
                  setSearch('')
                  setActiveViewId(null)
                  setPanelOpen(false)
                }}
                className={`flex-1 text-left px-3 py-1.5 text-sm transition-colors flex items-center gap-2 ${
                  selectedFolder === f.id
                    ? 'text-text-primary bg-surface-elevated'
                    : 'text-text-muted hover:text-text-secondary'
                }`}
              >
                <Folder size={14} className="shrink-0" />
                {f.name}
              </button>
              <button
                onClick={() => deleteFolder.mutate(f.id)}
                className="opacity-0 group-hover:opacity-100 pr-2 text-text-muted hover:text-red-400 transition-colors"
                aria-label="Delete folder"
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
      </aside>

      {/* Main area */}
      <main className="flex-1 flex flex-col min-w-0 bg-surface-base p-6 overflow-hidden">
        <PageHeader
          title={headerTitle}
          description={`${displayNotes.length} note${displayNotes.length === 1 ? '' : 's'}`}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <IconButton
                icon={<PanelLeft size={16} />}
                aria-label="Toggle notes panel"
                variant="ghost"
                className="md:hidden"
                onClick={() => setPanelOpen((v) => !v)}
              />
              {mainTab === 'editor' && (
                <div role="group" aria-label="Saved views" className="flex items-center gap-1.5">
                  <div className="w-40 shrink-0">
                    <select
                      aria-label="Saved view"
                      value={activeView?.id ?? ''}
                      onChange={(e) => setActiveViewId(e.target.value || null)}
                      className={FIELD_CLASS}
                    >
                      <option value="">All notes</option>
                      {views.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  {activeView && (
                    <IconButton
                      icon={<Settings2 size={16} />}
                      aria-label="Edit view"
                      variant="ghost"
                      onClick={() => setEditingView(activeView)}
                    />
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    icon={<Plus size={14} />}
                    onClick={() => setEditingView(null)}
                    disabled={views.length >= MAX_NOTE_VIEWS}
                    title={views.length >= MAX_NOTE_VIEWS ? `Saved views are limited to ${MAX_NOTE_VIEWS}` : undefined}
                  >
                    New view
                  </Button>
                  {viewSaveError && (
                    <p role="alert" className="text-xs text-red-700 dark:text-red-400">
                      {noteSaveError(viewSaveError)}
                    </p>
                  )}
                </div>
              )}
              <div role="group" aria-label="Notes main view" className="flex items-center bg-surface-elevated border border-border rounded-lg p-0.5">
                <IconButton
                  icon={<FileText size={16} />}
                  aria-label="Editor"
                  aria-pressed={mainTab === 'editor'}
                  variant={mainTab === 'editor' ? 'primary' : 'ghost'}
                  onClick={() => setMainTab('editor')}
                />
                <IconButton
                  icon={<Network size={16} />}
                  aria-label="Graph"
                  aria-pressed={mainTab === 'graph'}
                  variant={mainTab === 'graph' ? 'primary' : 'ghost'}
                  onClick={() => setMainTab('graph')}
                />
              </div>
              {mainTab === 'editor' && !activeView && <ViewToggle value={view} onChange={setView} />}
              {mainTab === 'editor' && (
                <>
                  <Button type="button" variant="ghost" onClick={() => setClipOpen(true)} icon={<Link2 size={16} />}>
                    Clip
                  </Button>
                  <Button type="button" onClick={handleNewNote} icon={<Plus size={16} />}>
                    New note
                  </Button>
                </>
              )}
            </div>
          }
        />

        {saveError && (
          <p role="alert" className="text-xs text-red-700 dark:text-red-400 pb-2">
            {saveError}
          </p>
        )}

        {/* List on the left, selected note on the right */}
        <div className="flex-1 flex min-h-0 gap-6">
          <div
            className={`flex-1 min-w-0 overflow-y-auto ${
              showEditor ? 'hidden lg:block lg:w-80 lg:flex-none' : ''
            }`}
          >
            {mainTab === 'graph' ? (
              <GraphView />
            ) : (
              <>
                {isLoading && <p className="text-text-muted text-sm">Loading notes…</p>}

                {isError && (
                  <ErrorState title="Couldn't load notes." error={error} onRetry={() => void refetch()} />
                )}

                {!isLoading && !isError && displayNotes.length === 0 && (
                  <EmptyState
                    icon={<FileText size={44} />}
                    title={search ? 'No results' : activeView ? 'No notes match this view' : 'No notes yet'}
                    description={
                      search
                        ? 'Try a different search term.'
                        : activeView
                          ? 'Adjust the view filters to see more notes.'
                          : 'Create a note to get started.'
                    }
                    action={
                      !search ? (
                        <Button type="button" onClick={handleNewNote} icon={<Plus size={16} />}>
                          New note
                        </Button>
                      ) : undefined
                    }
                  />
                )}

                {!isLoading && !isError && displayNotes.length > 0 &&
                  (layout === 'kanban' ? (
                    <KanbanBoard
                      columns={columns}
                      getItemId={(note) => note.id}
                      renderCard={renderCard}
                      onMove={handleMove}
                    />
                  ) : groups ? (
                    <div className="space-y-4">
                      {groups.map((group, i) => (
                        // The index qualifier keeps keys unique: a value literally reading "No value" duplicates the engine's no-value bucket key.
                        <section key={`${i}-${group.key}`}>
                          <div className={`pb-2 ${LABEL_CLASS}`}>
                            {group.key} ({group.notes.length})
                          </div>
                          <DataTable
                            columns={tableColumns}
                            data={group.notes}
                            getRowKey={(note) => note.id}
                            fitContainer={showEditor}
                          />
                        </section>
                      ))}
                    </div>
                  ) : (
                    <DataTable
                      columns={tableColumns}
                      data={displayNotes}
                      getRowKey={(note) => note.id}
                      fitContainer={showEditor}
                    />
                  ))}
              </>
            )}
          </div>

          {showEditor && selectedNote && (
            <div className="flex-1 min-w-0 lg:border-l lg:border-border lg:pl-6">
              <NoteEditorPanel
                key={selectedNote.id}
                note={selectedNote}
                folders={folders}
                saving={saving}
                saveError={saveError}
                onSave={(payload) => {
                  if (payload.data) updateNote.mutate({ id: selectedNote.id, data: payload.data })
                  if (payload.properties) setProperties.mutate({ id: selectedNote.id, properties: payload.properties })
                }}
                onDelete={() => handleDelete(selectedNote.id)}
                onClose={() => setSelectedNoteId(null)}
                onOpenNote={setSelectedNoteId}
              />
            </div>
          )}
        </div>
      </main>

      {editingView !== undefined && (
        <NoteViewEditor
          view={editingView}
          knownKeys={knownKeys}
          folders={folders}
          onSave={(next) => {
            saveView(next)
            // Creating or editing a view makes it the active one.
            setActiveViewId(next.id)
          }}
          onDelete={(id) => {
            deleteView(id)
            if (activeViewId === id) setActiveViewId(null)
          }}
          onClose={() => setEditingView(undefined)}
        />
      )}

      {clipOpen && (
        <ClipUrlModal
          folderId={selectedFolder ?? null}
          folderName={selectedFolderName}
          onClipped={(note) => {
            setSelectedNoteId(note.id)
            setClipOpen(false)
          }}
          onOpenExisting={(id) => {
            setSelectedNoteId(id)
            setClipOpen(false)
          }}
          onClose={() => setClipOpen(false)}
        />
      )}
    </div>
  )
}
