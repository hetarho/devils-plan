# DESIGN Textured game UI
> r22 | Shared tokens, decorative assets, and game presentation

## decisions
- DESIGN-1 [o] Use a locally hosted 650-weight WOFF2 instance of the Hahmlet Korean serif for headings, the wordmark and prominent results. Use a Korean-capable system UI sans for descriptive copy, input controls and metadata.
  - Upstream font is provided by [Hypertype](https://github.com/hyper-type/hahmlet) under [SIL Open Font License 1.1](https://github.com/google/fonts/blob/main/ofl/hahmlet/OFL.txt). Include the license with the font.
- DESIGN-2 [o] Use a dark charcoal textile or paper texture for large surfaces, with legible ivory content and warm light on the borders. Use semantic colors for focus, status, and feedback.
- DESIGN-3 [o] Reuse one small set of shared sliced frames: panel, primary button, secondary button and field. Reuse spacing, typography and surface tokens across the ID screen, room list, settings, lobby, and game. →!DESIGN-19
  - The frame corners retain their geometry across widths. CSS controls spacing and layout. Surface and frame images provide most of the visual texture.
- DESIGN-4 [o] Present the cube assembly as a lit 3D object with softly beveled blocks, readable seams, and a contact shadow. Keep automatic rotation even and preserve the exact puzzle count and visibility. →! PLAY-1
  - The lighter cube faces and readable seams stay distinct against the darker game background. A browser without WebGL can still show the same rotating assembly.
  - The cube stage inside Either Or shows this same turning assembly, not a table of layers.
- DESIGN-5 [o] Match Card Janggi to the Wall Go table with alternating sand-colored squares, matte red and blue pieces and a dark neutral table. Mark the royal with 王 and distinguish smaller pieces by shape. Keep both home squares visible. →=DESIGN-11
  - In illustrated themes the royal is a generated picture of a matte wooden block with 王 carved in and inlaid in gold, one per seat colour. The mark is part of the object, the one character allowed inside generated art. Image-free themes set 王 as text on the coloured block. →!DESIGN-14
  - Make the movement diagram the focal point of each card, with its Korean name and movement instructions on the face. Show the same diagram in private and public play.
  - Highlight every legal card destination during selection or drag, including occupied slots. Keep the board and seats stationary while editing cards. Show legal squares for the selected piece and distinguish captures from empty destinations.
- DESIGN-6 [o] Use color-coded shape stamps on the primary cards in Secret Code and distinct printed suits, patterned backs and placement markers in Memory Poker. Keep shapes distinct when their colors are removed and provide accessible names for interactive components.
  - In illustrated themes, use picture assets for the card stock and backs. Keep printed marks crisp at hand size and keep ranks, clue values and other readable content separate from the artwork. →=DESIGN-11 →=DESIGN-14
- DESIGN-7 [o] A game screen is one screen: it fills the viewport like a game and is played without scrolling. The page never scrolls, and a screen never has two scrolling areas. Every game uses this one play shell.
  - The title, origin and settings share one compact row above the table. On a small screen the site bar gives way and its compact theme and sound controls stay at the end of that row.
    - Neither the title nor the origin line is cut: where they do not fit side by side, the origin line sits whole on a second line under the title, in smaller type.
  - The screen holds the table and my move: what everyone looks at and what I can press now. The table scales to the room it gets. My move is docked beside it on a wide stage and under it on a tall one.
  - Everything else is put away and opened on request: rules, standings, records, and boards or cards that are only there to consult. They open in a sheet, from the bottom edge on a narrow screen and over the table on a wide one. An open sheet is the only thing that scrolls.
  - A fact that a decision on the table rests on belongs to the table: a limit, a running total, a cost, the values in play, whose turn it is and the order, and the outcome of a round. It is shown where the move is made, at a size that reads at a glance. It is never put away, left inside a caption or shown only in the sheet.
  - Fit is measured, not assumed. When the table and my move do not fit, the screen first tightens its spacing and card faces, tries my move beside the table and under it, then puts away what I cannot act on, least needed first, and leaves a named chip to open it; several put-away pieces share one chip. What I can act on is never put away. A table drawn as one picture is scaled down as a whole instead, and its words keep their smallest size while it shrinks. →!DESIGN-21
  - Only when my own move still does not fit, as on a phone held sideways, does the table scroll, as one piece.
  - Nothing is drawn below a legible size. →!DESIGN-21 Board squares stay large enough to press, names stay on one line, and no control is covered or cut off.
  - A wide window keeps the status panel beside the table with the round, the clock and the standings; what does not fit there opens in the sheet. Any narrower window shows the status as one line with the way into the game information, and brings the final result out in the sheet once when the game ends.
  - The status line keeps one height while a game is played. The turn clock keeps its room while it is not shown, so my turn does not take room from the table.
  - A game without a table keeps its question and answer in the status panel, beside the board or under it. The panel shows what fits of the players and results, the outcome first; the rest opens in the sheet.
  - A screen that is a list, such as the catalogue or the room list, scrolls as one page and has no second scrolling area inside it. The button that moves on stays in view.

- DESIGN-8 [o] Show the Symmetry Puzzle bench as one free tabletop inside the play shell. Draw the pieces as flat cut tiles in their set colour. →!DESIGN-7 →!GAMES-19
  - The bench shows one colour set at a time and scales to the room it gets. Every piece stays whole and large enough to grab on a phone. Three colour tabs switch sets, and each set keeps its placements.
  - The colour tabs, the turn controls and the buzzer sit in the action dock and stay in view. Standings and rules go to the status panel.
  - The piece in hand lies above the others and shows a turn handle. A drag moves it and the handle turns it freely. Dock buttons and keys turn it by a step. Arrow keys move the focused piece. A modifier key gives a finer step for both.
  - While a piece is held, mark the edge or corner it is about to settle against.
  - Show nothing that tells a symmetric shape from any other: no completion mark for a colour, no axis and no target outline.
  - Pieces that overlap stay visibly overlapped. Every piece has an accessible name with its colour and number, and its outline stays distinct without colour.
  - A seat that has finished or left sees its bench locked.

- DESIGN-9 [o] Wall Go keeps its board at one size and in one place while the game is played, from the first pawn to the settled areas. Nothing that changes with the turn or the phase takes room from the board or gives it back. →!DESIGN-7 →~GAMES-14
  - The turn line stays on one line. The stage gives way first, then a long name. The step and whose turn it is stay whole.
  - Each seat is a tag of one fixed height: colour, name and one note line. The note shows the wall break left, a confirmed survivor, a seat that left, or the first-round area during the one-on-one. The seat whose turn it is is marked.
  - My move under the board keeps the height of its tallest state. The prompt, the pawn-kind buttons and the result fit inside it. Beside the board it takes the height that is left.
  - The wall to break is chosen on the board: the walls in the way are marked and pressed. There is no list of buttons for it.
  - The result is one row per seat: rank, name, area and outcome. The largest area shows only between equal areas, whole or not at all; a row too narrow for it leaves it to the game information.
  - The areas and largest areas of a settled round stay in the game information: the first round's during the one-on-one, the final ones at the result.
  - The row the play shell adds above the table once the game is over, with the button that moves on, is not covered: on a narrow screen the table makes room for it.

- DESIGN-10 [o] Outside the page the site shows its four-tile mark: the browser tab icon, the home-screen icon and the card a shared link unfolds into. →~PLAY-4 →~DESIGN-2
- DESIGN-11 [o] In illustrated themes, draw the objects of a game as pictures from the generated atlases: cards, chips, pieces, seats and their markers, and a control that stands for an object. A value a player reads stays text over the picture. Plain boxes and glyph text do not stand in for an object. An object whose look another decision fixes keeps that look. →~DESIGN-5 →~DESIGN-6 →~DESIGN-8
  - The mark is the header's 2×2 tiles with the same tilt, the two diagonal tiles lit amber, drawn as a lit object on the charcoal surface. It stays recognisable at 16 px.
  - The tab icon is a rounded charcoal badge, so it reads on light and dark tab bars. Home-screen icons are opaque and keep the mark inside the central safe circle, so platform masks never cut it.
  - A shared link shows a 1200×630 card: the wordmark 두뇌게임 in the display face (→!DESIGN-1), the site description, and the mark on the charcoal table. The card's words are set in the font, not drawn into the art.
  - Adding the site to a home screen keeps it a browser page; it does not become a stand-alone app window.

- DESIGN-12 [o] Offer the textured default, a terminal theme, and a code editor theme in the site bar. Apply the local selection across entry, rooms, play, and results without interrupting a round.
  - Remember the selection on this browser. Use the default when the preference is missing or unavailable.
  - Define the names, chrome, palette, and presentation preferences in a shared theme catalog. Screens consume shared style tokens and use the same controls and game state in every theme.

- DESIGN-13 [o] Give the terminal a prompt and the editor a file tab, with flat surfaces, monospace type, and a matching browser tab title. Use the image-free setting in both themes, with quiet sound and effects. →!DESIGN-14
  - Keep controls, instructions, alerts, and playable pieces readable and distinguishable. Returning to the default restores the player's sound choice.

- DESIGN-14 [o] A theme declares whether it uses image assets. Illustrated themes show their complete artwork. Image-free themes use CSS and text on shared surfaces, seats, scoreboards, cards, and controls, including assets local to a game.
  - Keep visual game information and interactions available in an image-free theme. Plain marks distinguish represented objects and observation variants. Generated geometry may remain where the shape is the question.
  - Apply the choice during play. The selected artwork and its fallback share the same layout, values, and round state.

- DESIGN-15 [o] Use a command prompt palette in the terminal theme. Draw the page, panels, fields, and ordinary controls on black with white or neutral gray text. Use pale green for the primary action.
  - Keep the game information and the cues that distinguish a piece or a move. →!DESIGN-14

- DESIGN-16 [o] All games and the legend bundle share the look of the Wall Go 2 table. Use a dark neutral table, sand-coloured playing surfaces, matte pieces in seat colours and warm light on the edges. →=DESIGN-9 →~DESIGN-5 →!GAMES-23
  - The bundle step shows two covers, one per bundle. The legend list shows inductee cards: a framed cover, the season·episode·match line and one induction line, both set in the site fonts over the picture, on a shade that keeps every caption line clear over the brightest part of its cover at every size. The frame, the covers and each legend game's board, pieces, tiles and chips are generated pictures with no lettering inside the art. →=DESIGN-11 →~GAMES-4
  - The illustrated table and the objects in play use picture assets in every game. Keep the playing area distinct from the surrounding controls, with ivory type on charcoal and dark ink on sand. →=DESIGN-2 →=DESIGN-11
  - Retain each game's distinct diagrams, artwork, geometry and meaningful colours. Preserve visual clues, hidden information, control targets and the size and position of the play area as turns change. →~DESIGN-4 →~DESIGN-5 →~DESIGN-6 →~DESIGN-8 →~DESIGN-17
  - Image-free themes draw the frames, covers, boards and pieces in CSS and text. →!DESIGN-14
  - A legend game plays in the play shell with the public turn clock and keeps its board at one size while it is played. →!DESIGN-7 →!PLAY-12 →~DESIGN-9
    - Its seat tags and strips keep one size and place from the first round to the final result: a value that comes later, a submitted mark, an equation, a used card or an outcome, takes room kept for it or fits inside the tag.
    - My own seat and a round's winning seat are marked by more than a thin line, and a result line names the winning seat.
    - A card shows its value whole at a size that reads at a glance, and a tier by a written mark as well as colour ← a thin frame colour alone is missed.
    - Every control on a legend table is at least 44 px on each side ← a finger press.
  - On the season 2 Wall Go table each of the four seat colours has its own pawn picture: the fourth a matte green pawn drawn with the texture, light and view of the other three, never another picture in its place.

- DESIGN-17 [o] Gradation plays on a picture table of its own on the default charcoal table with warm light on the borders: each seat's screen with its seven cups, the number cubes, the duel stand, the seat plates and the duel score are generated pictures in the site's own design, not the broadcast set, with no lettering inside the art. →!DESIGN-2 →=DESIGN-11 →!DESIGN-7 →!GAMES-16 →=GAMES-17
  - The four cup shades, 먹빛, 짙은 회색, 밝은 회색 and 백색, differ in lightness, not only in hue, and stay apart in grayscale. The two ends of the row are the darkest. ← the shade is all a rival learns of a played cup
  - A cup is drawn face down, lifted to show its cube, used, or as a place a cube or cup can be set.
  - A number cube is a blank cube picture with its number set as text over it. A value with no cube left is drawn spent.
  - The table keeps in view the duel's two seats and who leads, the round of seven and each duel seat's points, the shades each duel seat has left, my cups and my total against 30, the stand, and each seat's wins, streak and place in the waiting order.
  - Every move keeps both tap and drag: a cube into a cup, a cube back out, closing the screen, a cup onto the stand. Each cup and cube control has an accessible name with its shade or number.
  - Moves are animated with the site's banners, bursts and sounds: a cube drops into its cup, a played cup slides to the stand, both cups lift at the reveal, the round winner's cup is marked, a duel win raises a banner and two wins in a row end the match in a victory effect.
  - Image-free themes draw the same layout, values and round state in CSS and text. →!DESIGN-14
  - The moves the server accepts and their outcomes do not change.

- DESIGN-18 [o] Where a game gives a player places to fill before committing, such as slots, a rack, a tray, cells or markers, each place is independent. Any element goes into any place in any order, and any placed element comes out on its own. →~DESIGN-7 →~DESIGN-11
  - Drag is the main gesture: from the hand into a place, from one place to another, and out. A placed element released away from its group of places returns to the hand. A release inside the group that hits no place, or a cancelled drag, changes nothing.
  - An element from the hand dropped on a filled place replaces the one there, which returns to the hand. A placed element dropped on another filled place exchanges the two.
  - A placed element also comes out by a small × on it, or by Delete or Backspace while it has the focus. Choosing an element and then its place by tap or keyboard does the same as a drag.
  - The × has a press area of at least 44 px. Where a place is too small to carry it beside the element, the × shows only on the element that is held or focused.
    - It stays next to its element, at a corner or directly above or below it, so that it is plain which element it takes out. It is never farther than the neighbouring place.
    - On a grid too dense for 44 px there, its press area shrinks to the free room, at least 32 px ← a smaller × beside the piece is easier to find and press than a full-size one several rows away
    - It covers neither the middle of any place nor any other control, the rules button, the chips and text fields included.
  - No control takes back the last element, and no separate button or bin removes one ← a stack order makes a player undo good choices to reach an old one
  - A place left empty stays empty, and the other elements do not shift. An order a rule fixes is applied or checked when the player commits, not by moving elements during editing.
    - Gradation is the exception: its cups always hold the cubes in ascending order ← the shade of a played cup tells the rival how high its number can be →!DESIGN-17
  - Interchangeable coins and chips have no numbered place: dropping one on the tray or point adds one, and taking one off removes one.
  - Drawing a route or a wall step by step is not filling places and keeps its own undo.
  - Image-free themes keep the same places, gestures and ×. →!DESIGN-14

- DESIGN-19 [o] A surface that grows with its content or its place, such as a button, panel, field, nameplate, plaque, slip, tray or banner, is drawn from pieces: corners, edges and a middle. One whole picture is never stretched over it. →=DESIGN-3 →=ARCH-15
  - Corners keep a fixed size and shape. Only the edges and the middle stretch or repeat: a textured edge or middle repeats, a plain one may stretch.
  - A corner or edge of the same shape may be mirrored or rotated and used again, where the light on it still comes from above.
  - A detail that must not stretch, such as a rivet, a wax seal, a bow, a crest or a ribbon tail, is a corner, an end cap or a separate picture of fixed size. It never lies in an edge or middle that stretches.
  - A corner shows its own shape at the size it is drawn: at least 12 CSS px on a panel, nameplate or plaque and at least 8 CSS px on a button, field or cell. A smaller surface gets a frame drawn for that size, not a shrunken large one.
  - Lit, dim and pressed states of one surface share the same slices and corner size, so a change of state moves nothing.
  - An object that keeps its proportions, such as a coin, a pawn, a card face or a cover, stays one whole picture and scales evenly in both directions.
- DESIGN-20 [o] No picture looks blurred or too small to recognise. →~DESIGN-7 →~DESIGN-11
  - A picture has at least 2 image pixels per CSS px at the largest size the site draws it, and at least 3 where it is drawn at 64 CSS px or less and in every sliced piece ← phones are 3× screens. The part actually shown counts, not the file or its empty margin.
  - More pixels come from a new drawing or a larger original. Enlarging a small picture does not count.
  - A picture that tells the player something is at least 24 CSS px on its shorter side, and at least 20 at the tightest faces. Where even that does not fit, a flat sign drawn for the small size, or the words alone, takes its place.
  - A picture drawn at 32 CSS px or less has a simple silhouette made for that size, not a detailed scene or object shrunk down.
  - Larger marks and corners take their room from spacing and empty margin. The board keeps its size, words stay whole and clear of the rims, and press areas do not shrink. →!DESIGN-7 →!DESIGN-9 →!DESIGN-16
  - This covers every picture of the site: shared controls, every game, the picker, the results and the effects. Work starts with Hidden Word.
- DESIGN-21 [o] Every word and number is large enough to read on a phone at a glance, on every screen and at every window width from 320 px. →!DESIGN-7 →=ARCH-16
  | step | size on screen | used for |
  |---|---|---|
  | body | 16 px or more | questions, instructions, names, scores and other values, words on buttons and in fields |
  | note | 14 px or more | captions, second lines, and short labels: the stage or round, the mark of my own seat, a seat's state, a badge, a unit, the clock |
  | tight | 12 px or more | captions and second lines at the tightest faces, and a mark inside a cell of a dense board |
  - At the tightest faces body text may go down to 14 px. A stage or round label and the mark of my own seat never go below 14 px. Nothing goes below 12 px.
  - The size is the one seen after any scaling. A table that is zoomed down draws its words larger by the same factor, so they stay at or above their step.
  - Every size comes from the shared steps. A screen sets no size of its own below them, and a size that follows its box or its parent has a step as its lower limit.
  - Room for larger words comes from spacing, picture sizes, a wrapped line, another arrangement and the sheet, in that order. Words never shrink below their step to make a screen fit.
  - A mark with no room for 12 px is not written: a flat sign takes its place, or the fact is shown where it has room. →!DESIGN-20
  - Every theme keeps these sizes. →~DESIGN-14
- DESIGN-22 [o] Words stay inside their own frame and clear of its ornaments. The layout of every screen follows the size of the pieces its frames are built from. →!DESIGN-19 →=ARCH-16
  - The room for words starts inside the rim of the frame on all four sides. A box is at least its rims plus its lines of text, so a small label gets a taller box or a frame drawn for that size, not words over the rim.
  - A ribbon tail, seal, rivet, bow, crest, mark or badge has a place of its own beside, above or below the words: a kept column or row, or the padding of its side. It is never laid over the area words can reach, whatever their length.
  - When words are longer than the box: the box grows first, then the line wraps between words, then only a player's name may end in an ellipsis. A stage or round label, the mark of my own seat, a value and a button's words are always whole.
  - A box with a fixed place in play is sized for its longest words from the start, so nothing moves when they change. →~DESIGN-9 →~DESIGN-16
  - Neighbouring boxes, frames and ornaments do not overlap each other. A word set over an object it names, such as a card face, stays inside that object's plain area.
  - Image-free themes keep the same room for words, without the ornaments. →!DESIGN-14
  - This covers every screen: the shell, sheets, entry, rooms, lobby, results and every game. Work starts with Hidden Word.

## chg
- r22 261222 DESIGN-21+ text steps of 16, 14 and 12 px measured after scaling, for every screen. DESIGN-22+ words inside the rim and clear of ornaments, and what gives way when they are long. DESIGN-7✎ a scaled table no further than it stays readable → its words keep their smallest size while it shrinks.
- r21 261222 DESIGN-19+ growing surfaces drawn from corners, edges and a middle, details at a fixed size. DESIGN-20+ image pixels per CSS px, smallest picture sizes and pictures made for small sizes. DESIGN-3✎ one frame texture → shared sliced frames for panel, primary button, secondary button and field.
- r20 261213 DESIGN-18✎ the × at least 44 px wherever it stands → next to its element, down to 32 px on a dense grid, and never over another control.
- r19 261213 DESIGN-18+ independent places in every game: drag in, between and out, × on the element, no take-back of the last one and no removal button or bin. DESIGN-5✎ the royal's 王 set as text over a pawn picture → carved into a generated picture of its own, text only in image-free themes.
- r18 261212 DESIGN-16✎ Wall Go look limited to legend games and excluded from season 3 → Wall Go 2 materials across all illustrated game tables and objects, preserving gameplay cues. DESIGN-6✎ unconstrained card material → illustrated stock and backs in Secret Code and Memory Poker, retaining stamps and suits.
- r17 261209 DESIGN-7✎ the heading row: no rule for an origin line that does not fit → title and origin never cut, the origin on a second line under the title. DESIGN-16✎ legend tables: seat tags and strips keep one size, my seat and the winner marked, the winner named, card values whole and tiers written, controls 44 px; inductee captions on a shade that keeps them clear.
- r16 261209 DESIGN-16✎ the fourth seat colour of the season 2 Wall Go table: no pawn picture of its own → a matte green pawn picture like the other three.
- r15 261209 DESIGN-16✎ DESIGN-17+ Season 3 screens keep their current look → do not take the legend look. Gradation gets a picture table: shaded cups, number cubes, screens, stand and seat plates as generated art, animated moves, CSS in image-free themes.
- r14 261209 DESIGN-16+ the legend bundle, inductee cards and legend tables in the Wall Go look, generated art without lettering, CSS in image-free themes; season 3 screens unchanged.
- r13 261208 DESIGN-15+ Set the terminal palette to black and neutral text with a pale green primary action.
- r12 261208 DESIGN-11✎ DESIGN-13✎ DESIGN-14+ Reduced decorative artwork → a catalog setting for all image assets, with CSS and text in the terminal and editor.
- r11 261208 DESIGN-7✎ DESIGN-12+ DESIGN-13+ Sound switch alone → compact theme and sound controls during narrow play. Add persistent terminal and code editor presentations.
- r10 261206 DESIGN-7✎ DESIGN-11+ Facts a decision rests on put away or left in captions with what is only consulted → shown on the table where the move is made and never put away. Game objects drawn as pictures from the atlases, read values as text over them.
