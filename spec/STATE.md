# STATE

## cfg
- level: mid
- lang: ko
- docs: en
- brief: domain
- always: ARCH DESIGN

## ideation
| id | st |
|---|---|
| match-records | open@261207 |
| difficulty-redesign | ready@261208 |

## ssot
| id | rev | tasked | pending | [?] |
|---|---|---|---|---|
| ADMIN | 1 | 1 | - | 0 |
| ARCH | 10 | 10 | - | 0 |
| DESIGN | 10 | 10 | - | 0 |
| GAMES | 32 | 31 | GAMES-10✎ GAMES-21✎ GAMES-2✎ GAMES-8✎ GAMES-11✎ GAMES-15✎ GAMES-16✎ GAMES-19✎ GAMES-20✎ | 0 |
| PLAY | 17 | 16 | PLAY-9✎ | 1 |

## tasks
| id | title | ssot | dep | st | lane |
|---|---|---|---|---|---|
| T224 | Add the admin and AI seat message contracts | ADMIN ARCH | - | todo | - |
| T225 | Verify the admin password and admin token on the server | ADMIN ARCH | T224 | todo | - |
| T226 | Turn admin mode on and off from the ID screen | ADMIN ARCH PLAY DESIGN | T225 | todo | - |
| T227 | Let the Wall Go engine hold AI seats and list their options | ADMIN GAMES ARCH | - | todo | - |
| T228 | Accept AI seat choices from admins only | ADMIN GAMES PLAY ARCH | T225 | todo | - |
| T229 | Play AI seats' Wall Go turns from an injected decision client | ADMIN GAMES ARCH | T227 T228 | todo | - |
| T230 | Call the OpenRouter decision API when the key is set | ADMIN ARCH | T229 | todo | - |
| T231 | Show the AI choices to admins and the fallback notice | ADMIN GAMES DESIGN | T226 T228 T229 | todo | - |

## next
- gusta-implement-task T224
