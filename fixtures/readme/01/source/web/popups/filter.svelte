<script lang="ts">
  import { addFilter, type FilterAction, type FilterScope } from '../../core/filter.ts'
  import { parseQuery, QueryError } from '../../core/filter-query.ts'
  import { previewRecalc } from '../../core/post.ts'
  import { AI_PROMPT } from '../../core/filter-prompt.ts'
  import Button from '../ui/button.svelte'
  import Popup from '../ui/popup.svelte'
  import Segmented from '../ui/segmented.svelte'

  let { scope }: { scope: FilterScope } = $props()

  let query = $state('')
  let action = $state<FilterAction>('delete')
  let error = $derived.by(() => {
    try {
      parseQuery(query)
    } catch (e) {
      if (e instanceof QueryError) return e.message
      throw e
    }
  })
  let affected = $state(0)

  $effect(() => {
    let timer = setTimeout(() => {
      affected = error ? 0 : previewRecalc(scope)
    }, 300)
    return () => clearTimeout(timer)
  })
</script>

<Popup title="Filter">
  <label>
    Posts
    <input bind:value={query} aria-invalid={!!error} spellcheck="false" />
  </label>
  {#if error}<p class="error">{error}</p>{/if}
  <aside>
    Ask any AI to write a filter: copy the prompt, add which posts you want to filter, and paste the answer here.
    <Button icon="copy" onclick={() => navigator.clipboard.writeText(AI_PROMPT)}>Copy AI prompt</Button>
  </aside>
  <Segmented bind:value={action} label="Action" options={{ delete: 'Delete', now: 'Read now', later: 'Read later' }} />
  <p>{action === 'delete' ? 'Deletes' : 'Moves'} {affected} unread {affected === 1 ? 'post' : 'posts'}</p>
  <Button icon="save" disabled={!!error} onclick={() => addFilter(scope, { action, query })}>Save</Button>
</Popup>
