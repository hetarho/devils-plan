// three.js is used through its plain API here and its types are not installed in this workspace. The cube scene
// is the only user; adding @types/three (with react-three-fiber and drei, ARCH-10) replaces these.
declare module 'three';
declare module 'three/examples/jsm/environments/RoomEnvironment.js';
declare module 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
