import { DropdownMenu as D, ContextMenu as C } from 'bits-ui'
import DropdownCheckboxItem from './dropdown-checkbox-item.svelte'
import DropdownContent from './dropdown-content.svelte'
import DropdownItem from './dropdown-item.svelte'
import DropdownRadioItem from './dropdown-radio-item.svelte'
import ContextContent from './context-content.svelte'
import ContextItem from './context-item.svelte'
import Label from './menu-label.svelte'
import Separator from './menu-separator.svelte'

export const DropdownMenu = {
  Root: D.Root,
  Trigger: D.Trigger,
  Group: D.Group,
  RadioGroup: D.RadioGroup,
  Content: DropdownContent,
  Item: DropdownItem,
  RadioItem: DropdownRadioItem,
  CheckboxItem: DropdownCheckboxItem,
  Label,
  Separator
}
export const ContextMenu = {
  Root: C.Root,
  Trigger: C.Trigger,
  Content: ContextContent,
  Item: ContextItem,
  Label,
  Separator
}
