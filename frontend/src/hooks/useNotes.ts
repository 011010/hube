import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { http } from '../services/api'
import { createCrudHooks } from './createCrudHooks'
import { useOfflineAction } from '../offline/useOfflineAction'
import type { Note, Folder, NoteProperty, ClipInput, Backlink } from '../types'
import type { NoteTitleEntry } from '../utils/linkTitles'

function isRecord(value: unknown): value is { id: string } & Record<string, unknown> {
  return typeof value === 'object' && value !== null && 'id' in value
}

export type NoteInput = Partial<Omit<Note, 'id' | 'created_at' | 'updated_at' | 'properties'>>
export type NoteUpdate = Partial<Omit<Note, 'properties'>>

const notesCrud = createCrudHooks<Note, NoteInput, NoteUpdate>(
  'notes',
  {
    list: () => http.get<Note[]>('/notes').then(r => r.data),
    create: (data: NoteInput) => http.post<Note>('/notes', data).then(r => r.data),
    update: (id: string, data: NoteUpdate) => http.put<Note>(`/notes/${id}`, data).then(r => r.data),
    delete: (id: string) => http.delete(`/notes/${id}`),
  },
  { itemQueryKey: id => ['note', id] },
)

export function useNotes(folderID?: string, enabled = true) {
  return useQuery<Note[]>({
    queryKey: ['notes', folderID ?? 'all'],
    queryFn: () => http.get('/notes', { params: folderID ? { folder_id: folderID } : {} }).then(r => r.data),
    enabled,
  })
}

export function useNote(id: string | null) {
  return useQuery<Note>({
    queryKey: ['note', id],
    queryFn: () => http.get(`/notes/${id}`).then(r => r.data),
    enabled: Boolean(id),
  })
}

/**
 * Notes linking to (or mentioning) `noteId`. Note updates invalidate the
 * `['note', id]` prefix, which also matches this key, so saving the note
 * refreshes the panel without an explicit call. (Creating and deleting notes
 * only invalidate the `['notes']` list.)
 */
export function useBacklinks(noteId: string | null) {
  return useQuery<Backlink[]>({
    queryKey: ['note', noteId, 'backlinks'],
    queryFn: () => http.get<Backlink[]>(`/notes/${noteId}/backlinks`).then(r => r.data),
    enabled: Boolean(noteId),
  })
}

/**
 * Note titles for the editor's `[[` autocomplete. The scope is global (`/notes`
 * without a folder filter): a wikilink can target any note, not only the
 * folder currently being browsed.
 *
 * The `['notes', 'titles']` key sits under the `['notes']` prefix that every
 * note mutation invalidates, so a rename or a new note refreshes the list
 * without an extra invalidation call. The caller controls `enabled` (the
 * editor passes whether it is mounted).
 */
export function useNoteTitles(enabled = true) {
  return useQuery({
    queryKey: ['notes', 'titles'],
    queryFn: () => http.get<Note[]>('/notes').then(r => r.data),
    select: (notes): NoteTitleEntry[] => notes.map(({ id, title }) => ({ id, title })),
    enabled,
  })
}

export function useSearchNotes(query: string) {
  return useQuery<Note[]>({
    queryKey: ['notes', 'search', query],
    queryFn: () => http.get('/notes/search', { params: { q: query } }).then(r => r.data),
    enabled: query.length > 1,
  })
}

export interface SemanticResult {
  note: Note
  score: number
}

export function useSemanticSearch(query: string) {
  return useQuery<SemanticResult[]>({
    queryKey: ['notes', 'semantic', query],
    queryFn: () =>
      http.post<SemanticResult[]>('/notes/semantic-search', { q: query, top_k: 5 }).then(r => r.data),
    enabled: query.length > 2,
    retry: false,
  })
}

export const useCreateNote = notesCrud.useCreate
export const useUpdateNote = notesCrud.useUpdate
export const useDeleteNote = notesCrud.useDelete

export function useSetNoteProperties() {
  return useOfflineAction<{ id: string; properties: NoteProperty[] }, NoteProperty[]>({
    method: 'PUT',
    url: v => `/notes/${v.id}/properties`,
    body: v => ({ properties: v.properties }),
    entityId: v => v.id,
    entityKeys: v => [['notes'], ['note', v.id]],
    optimistic: v => v.properties,
    patchList: (list, _v, entityId, optimistic) =>
      list.map(item =>
        isRecord(item) && item.id === entityId ? { ...item, properties: optimistic } : item,
      ),
  })
}

// Clips a web page into a new note. A 409 means the URL was clipped before
// and the error body carries `existing_id`; the caller decides what to do
// with it. Invalidations cover both the list and the single-note queries so
// a just-clipped note renders without waiting for a refetch.
export function useClipNote() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: ClipInput) => http.post<Note>('/notes/clip', input).then(r => r.data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['notes'] })
      qc.invalidateQueries({ queryKey: ['note'] })
    },
  })
}

export type GraphNodeType = 'note' | 'task' | 'project'
export type GraphEdgeType = 'link' | 'task' | 'project'

export interface NoteGraphNode {
  id: string
  label: string
  type: GraphNodeType
}

export interface NoteGraphEdge {
  source: string
  target: string
  type: GraphEdgeType
}

export interface NoteGraph {
  nodes: NoteGraphNode[]
  edges: NoteGraphEdge[]
}

export function useNoteGraph() {
  return useQuery<NoteGraph>({
    queryKey: ['notes', 'graph'],
    queryFn: () => http.get('/notes/graph').then(r => r.data),
  })
}

export function useFolders() {
  return useQuery<Folder[]>({
    queryKey: ['folders'],
    queryFn: () => http.get('/folders').then(r => r.data),
  })
}

export function useCreateFolder() {
  return useOfflineAction<{ name: string; parent_id?: string }, Folder>({
    method: 'POST',
    url: () => '/folders',
    body: v => v,
    entityKeys: () => [['folders']],
    optimistic: (v, entityId) => ({ ...v, id: entityId }) as Folder,
    patchList: (list, _v, entityId, optimistic) =>
      list.some(item => isRecord(item) && item.id === entityId)
        ? list
        : [optimistic, ...list],
  })
}

export function useDeleteFolder() {
  return useOfflineAction<string, unknown>({
    method: 'DELETE',
    url: id => `/folders/${id}`,
    entityId: id => id,
    entityKeys: () => [['folders']],
    optimistic: () => undefined,
    patchList: (list, _id, entityId) =>
      list.filter(item => !(isRecord(item) && item.id === entityId)),
  })
}
