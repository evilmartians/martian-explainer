<script lang="ts">
  import { routes } from '../../core/router.ts'
  import NavbarItem from './navbar-item.svelte'
</script>

<nav aria-label="Settings">
  <NavbarItem name="Posts" href={routes.posts} icon="posts" />
  <NavbarItem name="Filters" href={routes.filters} icon="filter" />
  <NavbarItem name="Categories" href={routes.categories} icon="folder" />
  <NavbarItem name="Accounts" href={routes.accounts} icon="account" />
</nav>
