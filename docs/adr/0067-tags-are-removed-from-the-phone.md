# Tags are removed from the phone

The user does not use Tags, so the phone no longer shows, reads or writes them. This removes the Tags of a Topic (`#backend`), the Tag Marks on a Topic card, the Tag colours, the Tag buttons of New Topic and Edit Topic, the Tags in the title sheet, the Tag rows and the Tag filter of Go to, and the read of the Config's Tags.

The phone goes first. The Host makes Tags and the phone only reads them, so a later Host that drops them cannot break a phone build that is installed. If the Host went first, a phone that still expects `tags` in each Topic and in each `snapshot` would fail to read the Host's answer.

We decide the following.

- **The phone reads no Tag.** A Topic has a title, a Note and a state. The parser of the Host Server's messages does not need `tags`, and it ignores a `tags` field that the Host still sends. The recorded Host Server fixtures keep their `tags`, because they are real Host output, so they also prove that the phone ignores them.
- **The phone sends no Tag.** Edit Topic sends `topic rename` and `topic note` only, and New Topic sends `create` with a title alone. The phone never sends `topic tag set`. A Topic that has Tags on the Host keeps them through any edit on the phone, until the Mac's own removal of Tags.
- **Go to ignores the Host's Tag rows.** A Host that still ranks Tags sends a row with a `tag` target and a `tags` list on each Topic row. The phone drops the Tag rows and a section that has only them, and it asks with no Tag. Each Topic row still opens.
- **Old ADRs stay as they are.** ADR 0024 and ADR 0032 describe Tags as the phone had them. They are history.

## Considered Options

- **Wait for the Host to remove Tags first.** Rejected: the phone would need to read a `tags` that may be there or not, and the phone has no use for them.
- **Keep the display and remove the editing.** Rejected: the user does not use Tags, so the Tag Marks, the Tag rows of Go to and the read of the Config's Tags cost space and a read for nothing.
