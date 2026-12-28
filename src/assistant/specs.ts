/**
 * The tools Claude gets in the Mac app: names, what they do and what they
 * take. Shared by the page (tools.ts carries them out) and the app's main
 * process (desktop/src/assistant.ts hands them to Claude Code), so this file
 * imports nothing that draws.
 */
import { FLOOR_MATERIALS, WALL_MATERIALS } from '../core/scene';

export interface ParamSpec {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'point' | 'size' | 'enum' | 'floors';
  description: string;
  optional?: boolean;
  values?: readonly string[];
}

export interface ToolSpec {
  name: string;
  description: string;
  params: Record<string, ParamSpec>;
  /** Changes the home (as opposed to reading it or moving the view). */
  changes: boolean;
}

const floor: ParamSpec = { type: 'integer', optional: true, description: 'Floor number from get_home (0 is the ground floor). Leave out for the floor on screen.' };
const room: ParamSpec = { type: 'string', description: 'Room id from get_home, such as "living".' };
const color: ParamSpec = { type: 'string', description: 'Colour as #rrggbb.' };
const piece: ParamSpec = { type: 'string', description: 'Piece id from get_room, such as "sofa-3-1".' };
const edge: ParamSpec = { type: 'integer', description: 'Wall number from get_room (edge i runs from corner i to corner i + 1).' };

export const TOOLS: readonly ToolSpec[] = [
  { name: 'get_home', changes: false, description: 'The home on screen: its floors and rooms with ids, sizes and finishes, and which floor and room the owner is looking at. Call this first.', params: {} },
  { name: 'get_room', changes: false, description: 'One room in detail: its corners, each wall (number, compass side, length, colour, material, the room behind it), its doors and windows, and every piece of furniture with id, position, turn, size and colour.', params: { floor, room } },
  { name: 'list_catalogue', changes: false, description: 'The pieces that can be added, with their keys and real sizes (width, height, depth in metres).', params: {} },
  { name: 'list_styles', changes: false, description: 'The ready-made whole-home styles and the floor and wall materials.', params: {} },
  { name: 'show_room', changes: false, description: 'Shows one room on its own on the plan, so the owner sees what you are changing. Use it before changing a room the owner is not already looking at.', params: { floor, room } },
  { name: 'look', changes: false, description: 'A picture of the view on screen right now, as the owner sees it. Use it to judge how a room looks, to check a change, or to see what "this" means. Call show_room first to look at a room the owner is not looking at.', params: {} },
  { name: 'save_option', changes: false, description: 'Keeps the home as it is now as one design option, with a picture of the view, for the owner to compare side by side. For "give me ideas" or "show me options": make the changes for one option, save_option, then start_over before the next. Two to four options.', params: { name: { type: 'string', description: 'A short name, two to four words, such as "Warm walnut".' }, about: { type: 'string', description: 'One short line on what this option changes.' } } },
  { name: 'start_over', changes: false, description: 'Puts the home back to how it was when the owner asked, to start the next design option. Saved options are kept.', params: {} },
  { name: 'show_floor', changes: false, description: 'Shows the plan of one floor.', params: { floor: { ...floor, optional: false } } },

  { name: 'paint_walls', changes: true, description: 'Paints every wall of a room, or one wall with `wall`.', params: { floor, room, color, wall: { ...edge, optional: true } } },
  { name: 'paint_floor', changes: true, description: 'Sets the colour of a room\'s floor, and its material if given ("none" for a plain floor).', params: { floor, room, color, material: { type: 'enum', optional: true, values: [...FLOOR_MATERIALS, 'none'], description: 'Floor material.' } } },
  { name: 'paint_ceiling', changes: true, description: 'Sets the colour of a room\'s ceiling.', params: { floor, room, color } },
  { name: 'set_wall_material', changes: true, description: 'Gives every wall of a room (or one wall) a material, keeping its colour. "none" makes it plain paint.', params: { floor, room, material: { type: 'enum', values: [...WALL_MATERIALS, 'none'], description: 'Wall material.' }, wall: { ...edge, optional: true } } },
  { name: 'set_all_floors', changes: true, description: 'Gives every indoor floor of one storey the same material and colour (balconies and terraces keep theirs).', params: { floor, material: { type: 'enum', values: [...FLOOR_MATERIALS, 'none'], description: 'Floor material.' }, color } },
  { name: 'apply_style', changes: true, description: 'Restyles walls, floors, ceilings and furniture colours in one go, keeping the furniture where it is: one room with `room`, else every indoor room of the floor, or of the home with all_floors. Keys come from list_styles.', params: { style: { type: 'string', description: 'Style key, such as "japandi".' }, floor, room: { ...room, optional: true, description: 'Only this room (id from get_home).' }, all_floors: { type: 'boolean', optional: true, description: 'True for every floor of the home. Default: only the one floor.' } } },
  { name: 'paint_piece', changes: true, description: 'Sets the colour of a piece of furniture.', params: { floor, piece, color } },

  { name: 'add_piece', changes: true, description: 'Adds a piece from the catalogue to a room. It is placed where it fits, as near `near` as it can. Wall pieces (paintings, mirrors, shelves) hang on the nearest wall.', params: { floor, room, key: { type: 'string', description: 'Catalogue key from list_catalogue.' }, near: { type: 'point', optional: true, description: 'Plan point [x, y] in metres to place it near. Default: the middle of the room.' }, turn: { type: 'number', optional: true, description: 'Turn in degrees, clockwise on the plan. 0 faces down the page (+y).' } } },
  { name: 'swap_piece', changes: true, description: 'Swaps a piece for another from the catalogue, standing where the old one stood and turned the same way. Use it for "swap the sofa for a corner sofa" or "a bigger bed".', params: { floor, piece, key: { type: 'string', description: 'Catalogue key from list_catalogue.' } } },
  { name: 'move_piece', changes: true, description: 'Moves a piece so its centre is at a plan point. Refused if it would end up in a wall or on another piece.', params: { floor, piece, to: { type: 'point', description: 'Plan point [x, y] in metres.' } } },
  { name: 'turn_piece', changes: true, description: 'Turns a piece to an angle, clockwise on the plan. 0 faces down the page (+y), 90 faces left (-x), 180 up (-y), 270 right (+x).', params: { floor, piece, angle: { type: 'number', description: 'Degrees.' } } },
  { name: 'resize_piece', changes: true, description: 'Changes the size of a piece: [width, height, depth] in metres.', params: { floor, piece, size: { type: 'size', description: '[width, height, depth] in metres.' } } },
  { name: 'take_out_piece', changes: true, description: 'Takes a piece out of the home. It can be put back.', params: { floor, piece } },
  { name: 'put_back_piece', changes: true, description: 'Puts a piece that was taken out back, where it was or near a point.', params: { floor, piece, near: { type: 'point', optional: true, description: 'Plan point [x, y] in metres.' } } },
  { name: 'empty_room', changes: true, description: 'Takes every piece out of a room.', params: { floor, room } },
  { name: 'arrange_room', changes: true, description: 'Rearranges the pieces already in a room by interior design rules. Without `option`, lists the arrangements that work; with it, applies one.', params: { floor, room, option: { type: 'integer', optional: true, description: 'Number of the arrangement from the list.' } } },
  { name: 'fit_kitchen', changes: true, description: 'Fits a run of kitchen units along one wall of a room.', params: { floor, room, wall: edge } },

  { name: 'build_home', changes: true, description: 'Makes a new home from a floor plan, usually one the owner attached as a picture, and opens it. Read the plan carefully first: every room with its name and corners, the dimensions written on it (convert feet and inches to metres: 1 ft = 0.3048 m), doors and windows. Corners go on the centre lines of the walls, so rooms side by side share an edge; the app draws the walls. x runs right along the page, y down it, 0,0 at the top left of the building. Missing a size? Scale it from one that is written. If it refuses, fix what it lists and call it again.', params: {
    title: { type: 'string', description: 'A name for the home, such as "Plot 14 house".' },
    units: { type: 'enum', values: ['ft', 'm', 'cm'], optional: true, description: 'How sizes are shown: the units the plan is drawn in.' },
    front: { type: 'enum', values: ['north', 'east', 'south', 'west'], optional: true, description: 'Which way the bottom edge of the plan faces, if the plan has a north arrow or the owner says.' },
    wall_thickness: { type: 'number', optional: true, description: 'Inside walls, metres. Default 0.115 (a half-brick wall); 0.23 for a full brick.' },
    floors: { type: 'floors', description: 'The storeys from the ground up, each with its rooms, doors and windows.' },
  } },
  { name: 'move_wall', changes: true, description: 'Moves one wall of a room. Positive makes the room bigger; the room behind gives up the same space. Refused if rooms would overlap, a room gets too small, or a door would fall off its wall.', params: { floor, room, wall: edge, distance: { type: 'number', description: 'Metres; positive pushes the wall out.' } } },
  { name: 'add_opening', changes: true, description: 'Adds a door or window to a wall.', params: { floor, room, wall: edge, type: { type: 'enum', values: ['door', 'window'], description: 'Door or window.' }, at: { type: 'number', description: 'Distance in metres from the wall\'s first corner to the middle of the opening.' } } },
  { name: 'change_opening', changes: true, description: 'Slides a door or window along its wall, or makes it wider or narrower.', params: { floor, opening: { type: 'string', description: 'Opening id from get_room.' }, offset: { type: 'number', optional: true, description: 'New distance in metres from the wall\'s first corner to its near side.' }, width: { type: 'number', optional: true, description: 'New width in metres.' } } },
  { name: 'remove_opening', changes: true, description: 'Removes a door or window.', params: { floor, opening: { type: 'string', description: 'Opening id from get_room.' } } },
];

