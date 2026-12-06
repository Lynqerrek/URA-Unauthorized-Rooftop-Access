import * as THREE from 'three';
import { sampleWorldGroundHeight } from './physics';
import { ActiveHumanoidRagdoll, RagdollEngine } from './ragdoll';
import { HumanDummyBoxingStance } from './locomotion/dummyStance';
import { createHumanDummyRig } from './playerModel';
import { ProceduralTextureSet } from './textures';
import {
  FightingDummy,
  HitBodyPart,
  HitBodyPartPoints,
  LadderVolume,
  SurfaceType,
  SwingingDoor,
  WorldBoxCollider,
  WorldSweeper,
} from './types';

export interface WorldEnvironment {
  group: THREE.Group;
  colliders: WorldBoxCollider[];
  ladders: LadderVolume[];
  doors: SwingingDoor[];
  dummies: FightingDummy[];
  sweepers: WorldSweeper[];
  getBaseSurfaceAt: (x: number, z: number) => SurfaceType;
  dispose: () => void;
}

export function createSanAndreasWorld(
  textures: ProceduralTextureSet,
  ragdollEngine?: RagdollEngine
): WorldEnvironment {
  const group = new THREE.Group();
  const colliders: WorldBoxCollider[] = [];
  const ladders: LadderVolume[] = [];
  const doors: SwingingDoor[] = [];
  const dummies: FightingDummy[] = [];
  const sweepers: WorldSweeper[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  // Materials
  const grassMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.grass,
      roughness: 0.94,
      metalness: 0.0,
    })
  );
  const asphaltMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.asphalt,
      roughness: 0.88,
      metalness: 0.04,
    })
  );
  const culDeSacMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.asphalt,
      roughness: 0.88,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  const concreteMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.concrete,
      roughness: 0.84,
      metalness: 0.02,
    })
  );
  const woodMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.wood,
      roughness: 0.86,
      metalness: 0.0,
    })
  );
  const brownTileMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.brownTile,
      roughness: 0.84,
      metalness: 0.02,
    })
  );
  const crateMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.crate,
      roughness: 0.78,
      metalness: 0.04,
    })
  );
  const brickMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x8f4938,
      roughness: 0.88,
      metalness: 0.02,
    })
  );
  const steelMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x3b4248,
      roughness: 0.44,
      metalness: 0.68,
    })
  );
  const ladderRungMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xd0a236,
      roughness: 0.42,
      metalness: 0.45,
    })
  );
  const paintYellowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xdeb13c,
      roughness: 0.78,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  const paintWhiteMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe9e6dc,
      roughness: 0.78,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  const palmTrunkMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x6f5741,
      roughness: 0.92,
      flatShading: true,
    })
  );
  const palmFrondMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x3b6c30,
      roughness: 0.76,
      side: THREE.DoubleSide,
      flatShading: true,
    })
  );
  const hillMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x766c55,
      roughness: 0.96,
      flatShading: true,
    })
  );

  // Helper to add a visual box + exact 1:1 physics AABB collider
  const addBoxCollider = (
    cx: number,
    baseY: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    climbable = true,
    surface: SurfaceType = 'concrete'
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, h, d)), mat);
    mesh.position.set(cx, baseY + h / 2, cz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);

    colliders.push({
      minX: cx - w / 2,
      maxX: cx + w / 2,
      minY: baseY,
      maxY: baseY + h,
      minZ: cz - d / 2,
      maxZ: cz + d / 2,
      climbable,
      surface,
    });
    return mesh;
  };

  // 1. Extended Ground Terrain
  const groundPlane = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(340, 340)), grassMat);
  groundPlane.rotation.x = -Math.PI / 2;
  groundPlane.position.y = 0;
  groundPlane.receiveShadow = true;
  group.add(groundPlane);

  // Distant Los Santos hillside ring
  const hillPositions: [number, number, number, number, number][] = [
    [-95, -90, 55, 22, 42],
    [-25, -110, 80, 28, 45],
    [65, -102, 75, 24, 48],
    [110, -20, 48, 19, 85],
    [-115, 25, 46, 17, 92],
    [15, 115, 95, 21, 44],
  ];
  for (const [hx, hz, hw, hh, hd] of hillPositions) {
    const hill = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(Math.max(hw, hd) * 0.68, hh, 7)), hillMat);
    hill.position.set(hx, hh * 0.42, hz);
    hill.scale.set(1.2, 1, 0.9);
    group.add(hill);
  }

  // 2. Ganton Cul-de-Sac Asphalt Road + 50m Sprint Straightaway
  const straightRoad = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(66, 11)), asphaltMat);
  straightRoad.rotation.x = -Math.PI / 2;
  straightRoad.position.set(-19, 0.02, 0);
  straightRoad.receiveShadow = true;
  group.add(straightRoad);

  const culDeSac = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(14.5, 28)), culDeSacMat);
  culDeSac.rotation.x = -Math.PI / 2;
  culDeSac.position.set(22, 0.022, 0);
  culDeSac.receiveShadow = true;
  group.add(culDeSac);

  for (let x = -46; x <= 12; x += 5) {
    const dash = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(2.4, 0.22)), paintYellowMat);
    dash.rotation.x = -Math.PI / 2;
    dash.position.set(x, 0.044, 0);
    group.add(dash);
  }

  for (let i = 0; i <= 4; i++) {
    const mx = -40 + i * 10;
    const stripe = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.28, 3.2)), paintWhiteMat);
    stripe.rotation.x = -Math.PI / 2;
    stripe.position.set(mx, 0.046, -3.2);
    group.add(stripe);
  }

  // 3. Raised Sidewalks (0.14m curbs)
  addBoxCollider(-14, 0, -8.5, 72, 0.14, 6.0, concreteMat, false, 'concrete');
  addBoxCollider(-14, 0, 8.5, 72, 0.14, 6.0, concreteMat, false, 'concrete');

  // 4. Climbable Backyard Wooden Fences & Low Brick Walls
  addBoxCollider(-26, 0.14, -13.5, 8.5, 1.35, 0.28, woodMat, true, 'wood');
  addBoxCollider(-4, 0.14, -13.5, 5.2, 1.35, 0.28, woodMat, true, 'wood');
  addBoxCollider(18, 0.14, -13.5, 6.5, 0.85, 0.36, brickMat, true, 'concrete');
  addBoxCollider(10, 0.14, 12.2, 11.0, 1.15, 0.36, brickMat, true, 'concrete');

  // 6. Stepped Locomotion & Parkour Yard
  addBoxCollider(-34, 0.14, -11.5, 2.4, 0.6, 2.4, crateMat, true, 'wood');
  addBoxCollider(-34, 0.14, -14.2, 2.4, 1.35, 2.4, crateMat, true, 'wood');
  addBoxCollider(-34, 0.14, -17.0, 2.6, 2.1, 2.6, crateMat, true, 'wood');
  addBoxCollider(-34, 0.14, -20.2, 3.2, 3.1, 3.2, concreteMat, true, 'concrete');

  // Medium crates near spawn for instant jump / step-up / ledge-edge balance testing
  addBoxCollider(16, 0.02, 5.2, 1.8, 0.78, 1.8, crateMat, true, 'wood');
  addBoxCollider(18.5, 0.02, 5.5, 1.8, 1.48, 1.8, crateMat, true, 'wood');
  addBoxCollider(21.4, 0.02, 5.2, 2.0, 2.05, 2.0, crateMat, true, 'wood');

  // 6b. Two Locomotion Test Staircases off the North Sidewalk (Normal Steps + Bigger Steps)
  const buildStaircase = (
    centerX: number,
    startZ: number,
    baseY: number,
    width: number,
    stepCount: number,
    rise: number,
    run: number,
    treadMat: THREE.Material
  ) => {
    const topH = stepCount * rise;
    const stairMinZ = startZ - stepCount * run;
    const rampMeta = {
      minX: centerX - width * 0.5,
      maxX: centerX + width * 0.5,
      minZ: stairMinZ,
      maxZ: startZ,
      startY: baseY + Math.min(0.035, rise * 0.15),
      endY: baseY + topH,
    };
    for (let i = 0; i < stepCount; i++) {
      const h = (i + 1) * rise;
      const cz = startZ - (i + 0.5) * run;
      addBoxCollider(centerX, baseY, cz, width, h, run, treadMat, true, 'concrete');
      const stepCollider = colliders[colliders.length - 1];
      stepCollider.isStairStep = true;
      if (i === 0) {
        stepCollider.stairRamp = rampMeta;
      }
    }
    const landingDepth = 2.0;
    const landingZ = stairMinZ - landingDepth * 0.5;
    addBoxCollider(centerX, baseY, landingZ, width, topH, landingDepth, treadMat, true, 'concrete');

    // Architectural concrete side curbs/stringers flanking the stairs
    const totalRun = stepCount * run + landingDepth;
    for (const side of [-1, 1]) {
      const curbX = centerX + side * (width * 0.5 + 0.09);
      const curb = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.16, topH + 0.14, totalRun)),
        concreteMat
      );
      curb.position.set(curbX, baseY + (topH + 0.14) * 0.5, startZ - totalRun * 0.5);
      curb.castShadow = true;
      curb.receiveShadow = true;
      group.add(curb);
      colliders.push({
        minX: curbX - 0.08,
        maxX: curbX + 0.08,
        minY: baseY,
        maxY: baseY + topH + 0.14,
        minZ: startZ - totalRun,
        maxZ: startZ,
        climbable: false,
        surface: 'concrete',
      });
    }
  };

  // Staircase 1: Normal steps (11 x 0.14m rise, 0.34m run -> 1.68m height)
  buildStaircase(4.2, -11.5, 0.14, 2.6, 11, 0.14, 0.34, concreteMat);
  // Staircase 2: Bigger steps (6 x 0.28m rise, 0.56m run -> 1.82m height)
  buildStaircase(9.4, -11.5, 0.14, 2.8, 6, 0.28, 0.56, woodMat);

  // 7. Crouch-Only Low-Clearance Underpass Tunnel
  const tunnelX = -24;
  const tunnelZ = 14.5;
  addBoxCollider(tunnelX - 2.2, 0.14, tunnelZ, 0.7, 1.32, 5.0, brickMat, false, 'concrete');
  addBoxCollider(tunnelX + 2.2, 0.14, tunnelZ, 0.7, 1.32, 5.0, brickMat, false, 'concrete');
  addBoxCollider(tunnelX, 1.46, tunnelZ, 5.26, 0.55, 5.14, concreteMat, true, 'concrete');

  // 8. Twin 3x-Height Ganton Lookout Watchtowers with Precision Steel/Wood Ladders
  const towerPadY = 0.14;
  const deckBaseY = 13.96; // 3x original height (4.74m -> 14.22m deck top)
  const deckThick = 0.26;
  const deckTopY = deckBaseY + deckThick; // 14.22m

  const addBrace = (x: number, y: number, z: number, len: number, rotZ: number, rotY: number) => {
    const brace = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(len, 0.11, 0.11)), steelMat);
    brace.position.set(x, y, z);
    brace.rotation.set(0, rotY, rotZ);
    brace.castShadow = true;
    group.add(brace);
  };

  const addBeam = (x: number, y: number, z: number, w: number, h: number, d: number) => {
    const beam = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, h, d)), steelMat);
    beam.position.set(x, y, z);
    beam.castShadow = true;
    beam.receiveShadow = true;
    group.add(beam);
  };

  const buildWatchtower = (towerX: number, towerZ: number, eastJumpGap: boolean) => {
    // Concrete base pad
    addBoxCollider(towerX, 0, towerZ, 4.2, towerPadY, 4.2, concreteMat, false, 'concrete');

    // 4 tall steel support columns
    for (const sx of [-1.68, 1.68]) {
      for (const sz of [-1.68, 1.68]) {
        addBoxCollider(
          towerX + sx,
          towerPadY,
          towerZ + sz,
          0.3,
          deckBaseY - towerPadY,
          0.3,
          steelMat,
          false,
          'concrete'
        );
      }
    }

    // 3 structural bay tiers of horizontal tie-beams & diagonal braces on N, E, S bays
    // (West -X ladder face stays completely unobstructed from ground to deck!)
    const tierHeights = [
      towerPadY + (deckBaseY - towerPadY) * (1 / 6),
      towerPadY + (deckBaseY - towerPadY) * (3 / 6),
      towerPadY + (deckBaseY - towerPadY) * (5 / 6),
    ];
    for (let t = 0; t < tierHeights.length; t++) {
      const cy = tierHeights[t];
      const flip = t % 2 === 0 ? 1 : -1;
      addBrace(towerX + 1.68, cy, towerZ, 5.15, 0.84 * flip, Math.PI / 2);
      addBrace(towerX, cy, towerZ - 1.68, 5.15, 0.84 * flip, 0);
      addBrace(towerX, cy, towerZ + 1.68, 5.15, -0.84 * flip, 0);

      if (t < tierHeights.length - 1) {
        const tieY = towerPadY + (deckBaseY - towerPadY) * ((t + 1) / 3);
        addBeam(towerX + 1.68, tieY, towerZ, 0.14, 0.16, 3.36);
        addBeam(towerX, tieY, towerZ - 1.68, 3.36, 0.16, 0.14);
        addBeam(towerX, tieY, towerZ + 1.68, 3.36, 0.16, 0.14);
      }
    }

    // Top observation platform (3.9m x 3.9m, top surface = 14.22m)
    addBoxCollider(towerX, deckBaseY, towerZ, 3.9, deckThick, 3.9, woodMat, true, 'wood');

    // Guardrails: North (-Z) walled, West (-X) has 1.24m center ladder exit opening,
    // South (+Z) left half-open for high-altitude falls, East (+X) walled or jump-gapped on front tower
    addBoxCollider(towerX, deckTopY, towerZ - 1.85, 3.9, 1.08, 0.2, steelMat, false, 'concrete');
    addBoxCollider(towerX - 1.85, deckTopY, towerZ - 1.28, 0.2, 1.08, 1.34, steelMat, false, 'concrete');
    addBoxCollider(towerX - 1.85, deckTopY, towerZ + 1.28, 0.2, 1.08, 1.34, steelMat, false, 'concrete');
    if (eastJumpGap) {
      addBoxCollider(towerX + 1.85, deckTopY, towerZ - 1.28, 0.2, 1.08, 1.34, steelMat, false, 'concrete');
      addBoxCollider(towerX + 1.85, deckTopY, towerZ + 1.28, 0.2, 1.08, 1.34, steelMat, false, 'concrete');
    } else {
      addBoxCollider(towerX + 1.85, deckTopY, towerZ, 0.2, 1.08, 3.9, steelMat, false, 'concrete');
    }

    // Precision Steel Ladder on West (-X) face
    const rungX = towerX - 2.08;
    const rungZ = towerZ;
    const railHalfWidth = 0.24;
    const railHeight = deckTopY - towerPadY + 0.76; // Extends 0.76m above deck top as exit grab rails
    const rungYs: number[] = [];
    for (let ry = 0.34; ry <= deckTopY + 0.04; ry += 0.34) {
      rungYs.push(Number(ry.toFixed(3)));
    }

    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.028, 0.028, railHeight, 8)),
        steelMat
      );
      rail.position.set(rungX, towerPadY + railHeight / 2, rungZ + side * railHalfWidth);
      rail.castShadow = true;
      group.add(rail);

      for (let by = 2.4; by <= deckTopY - 0.1; by += 2.35) {
        const bracket = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 0.06, 0.06)), steelMat);
        bracket.position.set(rungX + 0.08, by, rungZ + side * railHalfWidth);
        group.add(bracket);
      }
      const topBracket = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 0.06, 0.06)), steelMat);
      topBracket.position.set(rungX + 0.08, deckTopY - 0.12, rungZ + side * railHalfWidth);
      group.add(topBracket);
    }

    for (const ry of rungYs) {
      const rung = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.019, 0.019, railHalfWidth * 2, 8)),
        ladderRungMat
      );
      rung.rotation.x = Math.PI / 2;
      rung.position.set(rungX, ry, rungZ);
      rung.castShadow = true;
      group.add(rung);
    }

    // Solid physical collision for ladder up to deckTopY (active ladder climbing uses section 0b)
    // Keep the center exit opening above deckTopY completely open so jumping over the ladder works cleanly.
    colliders.push({
      minX: rungX - 0.042,
      maxX: rungX + 0.042,
      minY: towerPadY,
      maxY: deckTopY,
      minZ: rungZ - railHalfWidth - 0.032,
      maxZ: rungZ + railHalfWidth + 0.032,
      climbable: false,
      surface: 'concrete',
    });
    for (const side of [-1, 1]) {
      const rz = rungZ + side * railHalfWidth;
      colliders.push({
        minX: rungX - 0.032,
        maxX: rungX + 0.032,
        minY: deckTopY,
        maxY: towerPadY + railHeight,
        minZ: rz - 0.032,
        maxZ: rz + 0.032,
        climbable: false,
        surface: 'concrete',
      });
    }

    ladders.push({
      rungX,
      rungZ,
      outX: -1,
      outZ: 0,
      facingYaw: Math.PI / 2,
      railHalfWidth,
      baseY: towerPadY,
      topY: deckTopY,
      rungYs,
    });
  };

  // Front Watchtower (directly in front of the east tower, spaced so you can jump across onto its ladder!)
  buildWatchtower(29.5, 2.5, true);
  // Existing East Watchtower (3x taller)
  buildWatchtower(37.5, 2.5, false);

  // 9. Multi-Part Los Santos Palm Trees (with 1:1 leaning trunk + canopy colliders)
  const buildPalmTree = (tx: number, tz: number, height: number, leanAngle: number, rotY: number) => {
    const palm = new THREE.Group();
    palm.position.set(tx, 0.14, tz);
    palm.rotation.y = rotY;
    group.add(palm);

    const sinY = Math.sin(rotY);
    const cosY = Math.cos(rotY);
    const segs = 6;
    const segH = height / segs;
    let curY = 0;
    let curZ = 0;
    for (let i = 0; i < segs; i++) {
      const rBot = 0.24 - i * 0.022;
      const rTop = 0.215 - i * 0.022;
      const seg = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(rTop, rBot, segH + 0.08, 7)), palmTrunkMat);
      const tilt = leanAngle * ((i + 0.5) / segs);
      curZ += Math.sin(tilt) * segH * 0.45;
      seg.position.set(0, curY + segH * 0.5, curZ);
      seg.rotation.x = tilt;
      seg.castShadow = true;
      palm.add(seg);

      // Exact world-space trunk segment AABB so trunk collision follows the actual curve
      const wx = tx + sinY * curZ;
      const wz = tz + cosY * curZ;
      const rMid = (rBot + rTop) * 0.5;
      colliders.push({
        minX: wx - rMid,
        maxX: wx + rMid,
        minY: i === 0 ? 0 : 0.14 + curY,
        maxY: 0.14 + curY + segH,
        minZ: wz - rMid,
        maxZ: wz + rMid,
        climbable: false,
        surface: 'wood',
      });

      curY += segH;
    }

    const crown = new THREE.Group();
    crown.position.set(0, curY, curZ);
    palm.add(crown);

    const fronds = 7;
    for (let f = 0; f < fronds; f++) {
      const frondPivot = new THREE.Group();
      frondPivot.rotation.y = (f / fronds) * Math.PI * 2;
      frondPivot.rotation.x = 0.42 + (f % 2) * 0.18;
      const blade = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.55, 3.2, 4)), palmFrondMat);
      blade.scale.set(0.9, 1, 0.16);
      blade.rotation.x = Math.PI / 2;
      blade.position.z = 1.65;
      blade.castShadow = true;
      frondPivot.add(blade);
      crown.add(frondPivot);
    }

    // Elevated palm crown/frond canopy colliders (supports mid-air tree hits & secondary drops)
    const crownWX = tx + sinY * curZ;
    const crownWY = 0.14 + curY;
    const crownWZ = tz + cosY * curZ;
    colliders.push({
      minX: crownWX - 1.35,
      maxX: crownWX + 1.35,
      minY: crownWY - 0.34,
      maxY: crownWY + 0.14,
      minZ: crownWZ - 1.35,
      maxZ: crownWZ + 1.35,
      climbable: false,
      surface: 'wood',
    });
    colliders.push({
      minX: crownWX - 0.55,
      maxX: crownWX + 0.55,
      minY: crownWY + 0.14,
      maxY: crownWY + 0.38,
      minZ: crownWZ - 0.55,
      maxZ: crownWZ + 0.55,
      climbable: false,
      surface: 'wood',
    });
  };

  buildPalmTree(-22, -6.5, 8.2, 0.18, 0.4);
  buildPalmTree(-2, -6.5, 8.8, 0.14, 1.9);
  buildPalmTree(16, -9.8, 9.2, 0.22, 2.7);
  buildPalmTree(31, 9.5, 8.5, 0.16, -0.8);
  buildPalmTree(-36, 7.0, 9.0, 0.19, 0.9);
  buildPalmTree(-8, 6.8, 8.4, 0.15, -2.1);

  // 10. Perimeter Boundary Walls
  const bound = 48;
  const wallH = 1.4;
  addBoxCollider(0, 0, -bound, bound * 2, wallH, 1.2, brickMat, false, 'concrete');
  addBoxCollider(0, 0, bound, bound * 2, wallH, 1.2, brickMat, false, 'concrete');
  addBoxCollider(-bound, 0, 0, 1.2, wallH, bound * 2, brickMat, false, 'concrete');
  addBoxCollider(bound, 0, 0, 1.2, wallH, bound * 2, brickMat, false, 'concrete');

  // 11. Simple Brown Tile Swinging Test Door on North Sidewalk (near spawn)
  {
    const doorX = 2.5;
    const doorCenterZ = -8.2;
    const baseY = 0.14;
    const doorWidth = 1.20;
    const doorHeight = 2.16;
    const doorThick = 0.08;

    // Minimal concrete posts & header to anchor the test doorway
    addBoxCollider(doorX, baseY, doorCenterZ - 0.78, 0.24, 2.36, 0.36, concreteMat, false, 'concrete');
    addBoxCollider(doorX, baseY, doorCenterZ + 0.78, 0.24, 2.36, 0.36, concreteMat, false, 'concrete');
    addBoxCollider(doorX, baseY + 2.18, doorCenterZ, 0.28, 0.20, 1.92, concreteMat, false, 'concrete');

    const hingeX = doorX;
    const hingeZ = doorCenterZ - 0.60;
    const doorPivot = new THREE.Group();
    doorPivot.position.set(hingeX, baseY, hingeZ);
    group.add(doorPivot);

    // Plain brown tile door slab extending along +Z from hinge (0 .. doorWidth)
    const leafGeo = trackGeo(new THREE.BoxGeometry(doorThick, doorHeight - 0.02, doorWidth));
    const leafMesh = new THREE.Mesh(leafGeo, brownTileMat);
    leafMesh.position.set(0, doorHeight * 0.5 + 0.01, doorWidth * 0.5);
    leafMesh.castShadow = true;
    leafMesh.receiveShadow = true;
    doorPivot.add(leafMesh);

    doors.push({
      pivot: doorPivot,
      hingeX,
      hingeZ,
      baseY,
      width: doorWidth,
      height: doorHeight,
      thickness: doorThick,
      closedDirX: 0,
      closedDirZ: 1,
      angle: 0,
      angularVel: 0,
      minAngle: -Math.PI * 0.68,
      maxAngle: Math.PI * 0.68,
    });
  }

  // 12. Fighting Dummy (health-only sparring dummy near spawn)
  {
    const dummyX = 5.5;
    const dummyZ = 2.6;
    const baseY = 0.02;
    const maxHealth = 100;

    const dummyRoot = new THREE.Group();
    dummyRoot.position.set(dummyX, baseY, dummyZ);
    group.add(dummyRoot);

    const rubberMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1c1f24,
        roughness: 0.9,
        metalness: 0.05,
      })
    );
    const dummyPadRedMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xa62626,
        roughness: 0.46,
        metalness: 0.08,
      })
    );
    const dummyWrapMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x262930,
        roughness: 0.72,
        metalness: 0.04,
      })
    );
    const dummyBandMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe6dfd0,
        roughness: 0.65,
        metalness: 0.02,
      })
    );

    // Weighted rubber base + brushed steel collar sitting flush on ground (y = 0)
    const baseDisc = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.4, 0.44, 0.11, 14)), rubberMat);
    baseDisc.position.y = 0.055;
    baseDisc.castShadow = true;
    baseDisc.receiveShadow = true;
    dummyRoot.add(baseDisc);

    const collar = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.13, 0.17, 0.08, 12)), steelMat);
    collar.position.y = 0.15;
    collar.castShadow = true;
    collar.receiveShadow = true;
    dummyRoot.add(collar);

    // Spring-mounted upper body pivot (tilts along world X/Z when bumped)
    const bodyPivot = new THREE.Group();
    bodyPivot.position.y = 0.19;
    dummyRoot.add(bodyPivot);

    // Inner visual group rotated to face +X (toward player spawn)
    const visualBody = new THREE.Group();
    visualBody.rotation.y = Math.PI / 2;
    bodyPivot.add(visualBody);

    // Steel shaft + dual spring coils
    const post = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.058, 0.068, 0.56, 10)), steelMat);
    post.position.y = 0.28;
    post.castShadow = true;
    visualBody.add(post);

    for (const cy of [0.12, 0.18]) {
      const coil = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.078, 0.017, 8, 16)), steelMat);
      coil.rotation.x = Math.PI / 2;
      coil.position.y = cy;
      coil.castShadow = true;
      visualBody.add(coil);
    }

    // Padded waist/abdomen
    const waist = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.19, 0.16, 0.34, 14)), dummyWrapMat);
    waist.position.y = 0.69;
    waist.castShadow = true;
    waist.receiveShadow = true;
    visualBody.add(waist);

    // Padded red torso + crisp target strike band
    const chest = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.24, 0.20, 0.46, 14)), dummyPadRedMat);
    chest.position.y = 1.07;
    chest.castShadow = true;
    chest.receiveShadow = true;
    visualBody.add(chest);

    const strikeBand = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.246, 0.232, 0.12, 14)), dummyBandMat);
    strikeBand.position.y = 1.09;
    strikeBand.castShadow = true;
    visualBody.add(strikeBand);

    // Shoulder/upper-arm padded bolsters
    for (const side of [-1, 1]) {
      const shoulderPad = new THREE.Mesh(
        trackGeo(new THREE.CapsuleGeometry(0.075, 0.15, 5, 10)),
        dummyWrapMat
      );
      shoulderPad.position.set(side * 0.255, 1.13, 0.02);
      shoulderPad.rotation.z = side * 0.26;
      shoulderPad.rotation.x = 0.14;
      shoulderPad.castShadow = true;
      shoulderPad.receiveShadow = true;
      visualBody.add(shoulderPad);
    }

    // Rubber neck + padded head target + face guard strip
    const neck = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.072, 0.085, 0.12, 10)), rubberMat);
    neck.position.y = 1.35;
    neck.castShadow = true;
    visualBody.add(neck);

    const head = new THREE.Mesh(trackGeo(new THREE.CapsuleGeometry(0.118, 0.12, 6, 12)), dummyPadRedMat);
    head.position.y = 1.54;
    head.castShadow = true;
    head.receiveShadow = true;
    visualBody.add(head);

    const browGuard = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.15, 0.045, 0.06)), dummyWrapMat);
    browGuard.position.set(0, 1.57, 0.105);
    browGuard.castShadow = true;
    visualBody.add(browGuard);

    // Overhead crisp CanvasTexture health bar billboard
    const hpCanvas = document.createElement('canvas');
    hpCanvas.width = 256;
    hpCanvas.height = 64;
    const hpCtx = hpCanvas.getContext('2d');
    const hpTex = new THREE.CanvasTexture(hpCanvas);
    hpTex.colorSpace = THREE.SRGBColorSpace;
    const hpSpriteMat = new THREE.SpriteMaterial({
      map: hpTex,
      transparent: true,
      depthTest: true,
      depthWrite: false,
    });
    const hpSprite = new THREE.Sprite(hpSpriteMat);
    hpSprite.position.set(0, 2.08, 0);
    hpSprite.scale.set(1.12, 0.28, 1);
    dummyRoot.add(hpSprite);

    const dummyObj: FightingDummy = {
      id: 'training_dummy_1',
      kind: 'post',
      root: dummyRoot,
      bodyPivot,
      x: dummyX,
      z: dummyZ,
      baseY,
      radius: 0.34,
      height: 1.88,
      health: maxHealth,
      maxHealth,
      infiniteHealth: true,
      tiltX: 0,
      tiltZ: 0,
      tiltVelX: 0,
      tiltVelZ: 0,
      getCombatBodyPartPoints: (out: HitBodyPartPoints) => {
        const cx = dummyObj.x;
        const cz = dummyObj.z;
        const by = dummyObj.baseY;
        const tx = dummyObj.tiltX;
        const tz = dummyObj.tiltZ;
        out.HEAD.set(cx + tx * 1.15, by + 1.54, cz + tz * 1.15);
        out.CHEST.set(cx + tx * 0.85, by + 1.18, cz + tz * 0.85);
        out.STOMACH.set(cx + tx * 0.62, by + 0.90, cz + tz * 0.62);
        out.L_ARM.set(cx + tx * 0.80, by + 1.14, cz + tz * 0.80 + 0.22);
        out.R_ARM.set(cx + tx * 0.80, by + 1.14, cz + tz * 0.80 - 0.22);
        out.L_LEG.set(cx + tx * 0.30, by + 0.46, cz + tz * 0.30 + 0.12);
        out.R_LEG.set(cx + tx * 0.30, by + 0.46, cz + tz * 0.30 - 0.12);
      },
      updateHealthBar: () => {
        if (!hpCtx) return;

        hpCtx.clearRect(0, 0, hpCanvas.width, hpCanvas.height);

        // Dark frame panel (post dummy stays standard bar without damage-dealt readout)
        hpCtx.fillStyle = 'rgba(20, 23, 28, 0.92)';
        hpCtx.fillRect(8, 8, 240, 48);
        hpCtx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
        hpCtx.lineWidth = 2;
        hpCtx.strokeRect(8, 8, 240, 48);

        hpCtx.font = '600 16px "Plus Jakarta Sans", sans-serif';
        hpCtx.fillStyle = '#f5f5f4';
        hpCtx.textAlign = 'left';
        hpCtx.fillText('DUMMY', 18, 28);

        hpCtx.font = '600 16px "JetBrains Mono", monospace';
        hpCtx.textAlign = 'right';
        hpCtx.fillStyle = '#e7e5e4';
        hpCtx.fillText('INF', 238, 28);

        hpCtx.fillStyle = 'rgba(0, 0, 0, 0.8)';
        hpCtx.fillRect(18, 36, 220, 12);

        hpCtx.fillStyle = '#c93434';
        hpCtx.fillRect(18, 36, 220, 12);

        hpTex.needsUpdate = true;
      },
      dispose: () => {
        hpTex.dispose();
        hpSpriteMat.dispose();
      },
    };
    dummyObj.updateHealthBar();
    dummies.push(dummyObj);
  }

  const getBaseSurfaceAt = (x: number, z: number): SurfaceType => {
    const distCul = Math.hypot(x - 22, z);
    if (distCul <= 14.5 || (x >= -52 && x <= 24 && Math.abs(z) <= 5.5)) {
      return 'asphalt';
    }
    if (x >= -50 && x <= 22 && (Math.abs(z + 8.5) <= 3.0 || Math.abs(z - 8.5) <= 3.0)) {
      return 'concrete';
    }
    return 'grass';
  };

  const sampleWorldGround = (x: number, z: number, refY: number): number =>
    sampleWorldGroundHeight(colliders, getBaseSurfaceAt, x, z, refY);

  const resolveStandClearance = (
    x: number,
    z: number,
    floorY: number,
    radius: number
  ): { x: number; z: number } => {
    let rx = THREE.MathUtils.clamp(x, -44, 44);
    let rz = THREE.MathUtils.clamp(z, -44, 44);
    for (let pass = 0; pass < 4; pass++) {
      for (const box of colliders) {
        if (box.maxY <= floorY + 0.28 || box.minY >= floorY + 1.78) continue;
        const cx = THREE.MathUtils.clamp(rx, box.minX, box.maxX);
        const cz = THREE.MathUtils.clamp(rz, box.minZ, box.maxZ);
        const dx = rx - cx;
        const dz = rz - cz;
        const distSq = dx * dx + dz * dz;
        if (distSq < radius * radius) {
          if (distSq > 1e-6) {
            const dist = Math.sqrt(distSq);
            const pen = radius - dist;
            rx += (dx / dist) * pen;
            rz += (dz / dist) * pen;
          } else {
            const penLeft = Math.abs(rx - box.minX);
            const penRight = Math.abs(box.maxX - rx);
            const penFront = Math.abs(rz - box.minZ);
            const penBack = Math.abs(box.maxZ - rz);
            const m = Math.min(penLeft, penRight, penFront, penBack);
            if (m === penLeft) rx = box.minX - radius;
            else if (m === penRight) rx = box.maxX + radius;
            else if (m === penFront) rz = box.minZ - radius;
            else rz = box.maxZ + radius;
          }
        }
      }
      for (const door of doors) {
        if (floorY + 1.75 <= door.baseY || floorY >= door.baseY + door.height) continue;
        const c = Math.cos(door.angle);
        const s = Math.sin(door.angle);
        const leafX = door.closedDirX * c + door.closedDirZ * s;
        const leafZ = -door.closedDirX * s + door.closedDirZ * c;
        const normX = leafZ;
        const normZ = -leafX;
        const relX = rx - door.hingeX;
        const relZ = rz - door.hingeZ;
        const r = THREE.MathUtils.clamp(relX * leafX + relZ * leafZ, 0, door.width);
        const cx = door.hingeX + leafX * r;
        const cz = door.hingeZ + leafZ * r;
        const dx = rx - cx;
        const dz = rz - cz;
        const dist = Math.hypot(dx, dz);
        const minDist = radius + door.thickness * 0.5 + 0.04;
        if (dist < minDist) {
          const sideSign = relX * normX + relZ * normZ >= 0 ? 1 : -1;
          const nx = dist > 1e-5 ? dx / dist : normX * sideSign;
          const nz = dist > 1e-5 ? dz / dist : normZ * sideSign;
          const pen = minDist - dist;
          rx += nx * pen;
          rz += nz * pen;
        }
      }
    }
    return { x: rx, z: rz };
  };

  const formatHitPartTag = (part?: HitBodyPart): string => {
    switch (part) {
      case 'HEAD':
        return 'HEAD';
      case 'CHEST':
        return 'CHEST';
      case 'STOMACH':
        return 'GUT';
      case 'L_ARM':
        return 'L.ARM';
      case 'R_ARM':
        return 'R.ARM';
      case 'L_LEG':
        return 'L.LEG';
      case 'R_LEG':
        return 'R.LEG';
      default:
        return '';
    }
  };

  // 13. Articulated Human Sparring Dummy (Procedural boxing recoil while alive, 200 HP -> Edge-Slip Ragdoll collapse on KO)
  {
    const dummyX = 5.5;
    const dummyZ = -2.0;
    const baseY = 0.022;
    const initYaw = Math.PI / 2; // Faces +X toward spawn
    const maxHealth = 200;
    const dummyRadius = 0.31;

    const dummyRoot = new THREE.Group();
    dummyRoot.position.set(0, 0, 0);
    group.add(dummyRoot);

    const humanRig = createHumanDummyRig(textures);
    dummyRoot.add(humanRig.joints.root);

    // Overhead CanvasTexture health & damage-dealt billboard (only shown on human dummy)
    const hpCanvas = document.createElement('canvas');
    hpCanvas.width = 288;
    hpCanvas.height = 104;
    const hpCtx = hpCanvas.getContext('2d');
    const hpTex = new THREE.CanvasTexture(hpCanvas);
    hpTex.colorSpace = THREE.SRGBColorSpace;
    const hpSpriteMat = new THREE.SpriteMaterial({
      map: hpTex,
      transparent: true,
      depthTest: true,
      depthWrite: false,
    });
    const hpSprite = new THREE.Sprite(hpSpriteMat);
    hpSprite.position.set(dummyX, baseY + 2.12, dummyZ);
    hpSprite.scale.set(1.32, 0.476, 1);
    dummyRoot.add(hpSprite);

    const stance = new HumanDummyBoxingStance(
      humanRig.joints,
      dummyX,
      baseY,
      dummyZ,
      initYaw,
      colliders,
      doors,
      sampleWorldGround
    );

    const ragdollOpts = {
      startCalm: true,
      autoCalmWhenSettled: false,
      autoGetUp: false,
      syncRootToWorldZero: false,
      baseGroundSampler: (x: number, z: number) => (getBaseSurfaceAt(x, z) === 'asphalt' ? 0.022 : 0.0),
      doors,
      sweepers,
    };
    const deathRagdoll = ragdollEngine
      ? ragdollEngine.createHumanoidRagdoll(
          humanRig.joints,
          dummyX,
          dummyZ,
          initYaw,
          sampleWorldGround,
          colliders,
          ragdollOpts
        )
      : new ActiveHumanoidRagdoll(
          humanRig.joints,
          dummyX,
          dummyZ,
          initYaw,
          sampleWorldGround,
          colliders,
          ragdollOpts
        );

    let isDeadRagdoll = false;
    let isTrippedRagdoll = false;
    let koFloorTimer = 0;
    let stanceVelY = 0;
    let lastDummyMode = deathRagdoll.mode;
    let meterHudTimer = 0;
    const _headTmp = new THREE.Vector3();
    const _chestTmp = new THREE.Vector3();
    const _posTmp = new THREE.Vector3();
    const _pelTmp = new THREE.Vector3();
    const _velTmp = new THREE.Vector3();
    const _leanTmp = new THREE.Vector3();

    const triggerDummyRagdoll = (
      impWorldX: number,
      impWorldY: number,
      impWorldZ: number,
      strength: number,
      isHigh: boolean,
      strikeType: Parameters<typeof deathRagdoll.enterKnockoutFromLiveRig>[5],
      hitBodyPart: Parameters<typeof deathRagdoll.enterKnockoutFromLiveRig>[7],
      trippedWhileAlive: boolean
    ) => {
      if (isDeadRagdoll) return;
      isDeadRagdoll = true;
      isTrippedRagdoll = trippedWhileAlive && dummyObj.health > 0;
      koFloorTimer = 0;
      stanceVelY = 0;
      deathRagdoll.allowAutoGetUp = false;
      dummyObj.height = 0.36;
      stance.getStumbleVelocity(_velTmp);
      deathRagdoll.enterKnockoutFromLiveRig(
        impWorldX,
        impWorldY,
        impWorldZ,
        strength,
        isHigh,
        strikeType,
        stance.getYaw(),
        hitBodyPart,
        _velTmp.x,
        _velTmp.z,
        isTrippedRagdoll
      );
      deathRagdoll.getPelvisPosition(_pelTmp);
      dummyObj.x = _pelTmp.x;
      dummyObj.z = _pelTmp.z;
      dummyObj.updateHealthBar();
    };

    const dummyObj: FightingDummy = {
      id: 'human_dummy_1',
      kind: 'human',
      root: dummyRoot,
      bodyPivot: humanRig.joints.rollPivot,
      x: dummyX,
      z: dummyZ,
      baseY,
      radius: dummyRadius,
      height: 1.82,
      health: maxHealth,
      maxHealth,
      infiniteHealth: false,
      lastDamageDealt: 0,
      totalDamageDealt: 0,
      damageFlashTimer: 0,
      tiltX: 0,
      tiltZ: 0,
      tiltVelX: 0,
      tiltVelZ: 0,
      getActiveRagdoll: () => (isDeadRagdoll ? deathRagdoll : null),
      applyExternalNudge: (dx, dz, velX = 0, velZ = 0) => {
        if (!isDeadRagdoll) {
          stance.applyExternalPush(dx, dz, velX, velZ);
        }
      },
      getCombatTargetPoints: (outHead, outChest) => {
        if (isDeadRagdoll) {
          deathRagdoll.getCombatTargetPoints(outHead, outChest);
        } else {
          stance.getCombatTargetPoints(outHead, outChest);
        }
      },
      getCombatBodyPartPoints: (out) => {
        if (isDeadRagdoll) {
          deathRagdoll.getCombatBodyPartPoints(out);
        } else {
          stance.getCombatBodyPartPoints(out);
        }
      },
      updateHealthBar: () => {
        if (!hpCtx) return;
        const hpCur = Math.max(0, Math.ceil(dummyObj.health));
        const hpRatio = THREE.MathUtils.clamp(dummyObj.health / Math.max(1, dummyObj.maxHealth), 0, 1);
        const lastDmg = Math.max(0, Math.round(dummyObj.lastDamageDealt ?? 0));
        const totalDmg = Math.max(0, Math.round(dummyObj.totalDamageDealt ?? 0));
        const flash = THREE.MathUtils.clamp((dummyObj.damageFlashTimer ?? 0) / 1.4, 0, 1);
        const isKO = dummyObj.health <= 0;
        const isGettingUp = isDeadRagdoll && deathRagdoll.mode === 'GET_UP';
        const isTripped = isDeadRagdoll && !isKO && !isGettingUp;
        const partTag = formatHitPartTag(dummyObj.lastHitBodyPart);
        const vuln = isGettingUp ? deathRagdoll.getGetUpVulnerability() : 0;
        const vulnPct = Math.round(vuln * 100);

        hpCtx.clearRect(0, 0, hpCanvas.width, hpCanvas.height);

        hpCtx.fillStyle = 'rgba(18, 21, 26, 0.94)';
        hpCtx.fillRect(8, 6, 272, 92);
        hpCtx.strokeStyle = isGettingUp
          ? 'rgba(78, 168, 79, 0.85)'
          : isTripped
          ? 'rgba(251, 191, 36, 0.85)'
          : isKO || flash > 0.1
          ? 'rgba(248, 113, 113, 0.85)'
          : 'rgba(255, 255, 255, 0.24)';
        hpCtx.lineWidth = 2;
        hpCtx.strokeRect(8, 6, 272, 92);

        hpCtx.font = '600 15px "Plus Jakarta Sans", sans-serif';
        hpCtx.fillStyle = '#f5f5f4';
        hpCtx.textAlign = 'left';
        hpCtx.fillText('HUMAN DUMMY', 18, 25);

        hpCtx.font = '600 15px "JetBrains Mono", monospace';
        hpCtx.textAlign = 'right';
        hpCtx.fillStyle = isGettingUp
          ? '#86efac'
          : isTripped
          ? '#fbbf24'
          : isKO
          ? '#f87171'
          : hpRatio <= 0.25
          ? '#fca5a5'
          : '#e7e5e4';
        hpCtx.fillText(
          isGettingUp ? 'GETTING UP' : isTripped ? 'LOST BALANCE' : isKO ? 'KO' : `${hpCur} / ${dummyObj.maxHealth}`,
          270,
          25
        );

        // HP bar
        hpCtx.fillStyle = 'rgba(0, 0, 0, 0.84)';
        hpCtx.fillRect(18, 32, 252, 9);
        if (hpRatio > 0) {
          hpCtx.fillStyle = flash > 0.45 ? '#ef4444' : hpRatio <= 0.28 ? '#dc2626' : '#c93434';
          hpCtx.fillRect(18, 32, Math.max(2, Math.round(252 * hpRatio)), 9);
        }

        // Get-Up Ragdoll Meter (decreases from 100% -> 0% as dummy approaches full stand up)
        hpCtx.font = '600 11px "JetBrains Mono", monospace';
        hpCtx.textAlign = 'left';
        hpCtx.fillStyle = isGettingUp ? '#e7e5e4' : isDeadRagdoll ? '#fbbf24' : '#78716c';
        hpCtx.fillText(
          isGettingUp ? 'RAGDOLL METER' : isDeadRagdoll ? 'RAGDOLL METER' : 'STANDING',
          18,
          55
        );
        hpCtx.textAlign = 'right';
        hpCtx.fillStyle = isGettingUp
          ? vuln > 0.6
            ? '#fca5a5'
            : vuln > 0.25
            ? '#fde68a'
            : '#86efac'
          : isDeadRagdoll
          ? '#fbbf24'
          : '#78716c';
        hpCtx.fillText(
          isGettingUp ? `${vulnPct}%` : isDeadRagdoll ? '100%' : '0%',
          270,
          55
        );

        hpCtx.fillStyle = 'rgba(0, 0, 0, 0.84)';
        hpCtx.fillRect(18, 59, 252, 7);
        const meterFill = isGettingUp ? vuln : isDeadRagdoll ? 1 : 0;
        if (meterFill > 0.005) {
          hpCtx.fillStyle = isGettingUp
            ? vuln > 0.6
              ? '#ef4444'
              : vuln > 0.25
              ? '#f59e0b'
              : '#4ea84f'
            : '#f59e0b';
          hpCtx.fillRect(18, 59, Math.max(2, Math.round(252 * meterFill)), 7);
        }

        hpCtx.font = '700 14px "JetBrains Mono", monospace';
        hpCtx.textAlign = 'left';
        hpCtx.fillStyle = flash > 0.05 ? '#fca5a5' : '#e7e5e4';
        const lastLabel =
          lastDmg > 0 ? (partTag ? `-${lastDmg} ${partTag}` : `-${lastDmg} DMG`) : '0 DMG';
        hpCtx.fillText(lastLabel, 18, 87);

        hpCtx.font = '600 14px "JetBrains Mono", monospace';
        hpCtx.textAlign = 'right';
        hpCtx.fillStyle = '#d6d3d1';
        hpCtx.fillText(`TOTAL ${totalDmg}`, 270, 87);

        hpTex.needsUpdate = true;
      },
      applyHitImpulse: (impWorldX, impWorldZ, strength, isHigh, impWorldY = 0, strikeType, hitBodyPart) => {
        if (dummyObj.health <= 0) {
          if (isDeadRagdoll) {
            isTrippedRagdoll = false;
            deathRagdoll.applyStandingImpulse(
              impWorldX,
              impWorldY,
              impWorldZ,
              strength,
              isHigh,
              strikeType,
              hitBodyPart
            );
            if (deathRagdoll.mode === 'LIMP') {
              koFloorTimer = 0;
              deathRagdoll.allowAutoGetUp = false;
            }
            dummyObj.updateHealthBar();
            return;
          }
          triggerDummyRagdoll(
            impWorldX,
            impWorldY,
            impWorldZ,
            strength,
            isHigh,
            strikeType,
            hitBodyPart,
            false
          );
          return;
        }
        if (isDeadRagdoll) {
          deathRagdoll.applyStandingImpulse(
            impWorldX,
            impWorldY,
            impWorldZ,
            strength,
            isHigh,
            strikeType,
            hitBodyPart
          );
          if (deathRagdoll.mode === 'LIMP') {
            koFloorTimer = 0;
            deathRagdoll.allowAutoGetUp = false;
          }
          dummyObj.updateHealthBar();
          return;
        }
        const tripped = Boolean(
          stance.applyHitImpulse(impWorldX, impWorldZ, strength, isHigh, impWorldY, strikeType, hitBodyPart)
        );
        if (tripped) {
          triggerDummyRagdoll(
            impWorldX,
            impWorldY,
            impWorldZ,
            strength,
            isHigh,
            strikeType,
            hitBodyPart ?? (strikeType ? undefined : 'L_LEG'),
            true
          );
        }
      },
      stepArticulation: (dt) => {
        if ((dummyObj.damageFlashTimer ?? 0) > 0) {
          dummyObj.damageFlashTimer = Math.max(0, (dummyObj.damageFlashTimer ?? 0) - dt);
          if (dummyObj.damageFlashTimer === 0) {
            dummyObj.updateHealthBar();
          }
        }

        if (isDeadRagdoll) {
          if (deathRagdoll.mode === 'LIMP') {
            koFloorTimer += dt;
            if (koFloorTimer >= (isTrippedRagdoll ? 1.05 : 1.45)) {
              deathRagdoll.allowAutoGetUp = true;
            }
          }
          deathRagdoll.step(dt);
          if (deathRagdoll.mode !== lastDummyMode) {
            lastDummyMode = deathRagdoll.mode;
            meterHudTimer = 0;
            dummyObj.updateHealthBar();
          } else if (deathRagdoll.mode === 'GET_UP') {
            meterHudTimer += dt;
            if (meterHudTimer >= 0.04) {
              meterHudTimer = 0;
              dummyObj.updateHealthBar();
            }
          }
          deathRagdoll.getPelvisPosition(_pelTmp);

          if (deathRagdoll.hasFinishedRecovery()) {
            const recoveredYaw = deathRagdoll.getCurrentYaw();
            const preStandY = sampleWorldGround(_pelTmp.x, _pelTmp.z, _pelTmp.y + 0.5);
            const cleared = resolveStandClearance(_pelTmp.x, _pelTmp.z, preStandY, dummyRadius + 0.02);
            const standX = cleared.x;
            const standZ = cleared.z;
            const standY = sampleWorldGround(standX, standZ, _pelTmp.y + 0.5);
            const wasTripped = isTrippedRagdoll && dummyObj.health > 0;
            isDeadRagdoll = false;
            isTrippedRagdoll = false;
            koFloorTimer = 0;
            stanceVelY = 0;
            deathRagdoll.allowAutoGetUp = false;
            deathRagdoll.reset();
            deathRagdoll.restoreProceduralRigFrame();
            lastDummyMode = deathRagdoll.mode;
            stance.reset();
            stance.setHomePosition(standX, standY, standZ, recoveredYaw, true);
            dummyObj.x = standX;
            dummyObj.z = standZ;
            dummyObj.baseY = standY;
            dummyObj.height = 1.82;
            if (!wasTripped) {
              dummyObj.health = maxHealth;
            }
            dummyObj.lastDamageDealt = 0;
            dummyObj.lastHitBodyPart = undefined;
            dummyObj.updateHealthBar();
            hpSprite.position.set(standX, standY + 2.12, standZ);
            return;
          }

          deathRagdoll.getCombatTargetPoints(_headTmp, _chestTmp);
          dummyObj.x = _pelTmp.x;
          dummyObj.z = _pelTmp.z;
          dummyObj.baseY = Math.max(0, deathRagdoll.getGroundBaseY());
          dummyObj.height = deathRagdoll.mode === 'GET_UP' ? 1.45 : 0.45;

          const targetBadgeY = Math.max(_headTmp.y, _chestTmp.y, _pelTmp.y) + 0.56;
          hpSprite.position.x = THREE.MathUtils.damp(hpSprite.position.x, _chestTmp.x, 12, dt);
          hpSprite.position.z = THREE.MathUtils.damp(hpSprite.position.z, _chestTmp.z, 12, dt);
          hpSprite.position.y = THREE.MathUtils.damp(hpSprite.position.y, targetBadgeY, 12, dt);
          return;
        }

        const trippedMidStumble = stance.step(dt);
        stance.getWorldPosition(_posTmp);
        const targetGroundY = sampleWorldGround(_posTmp.x, _posTmp.z, dummyObj.baseY);
        const heightDiff = targetGroundY - dummyObj.baseY;
        if (heightDiff >= -0.36) {
          dummyObj.baseY = THREE.MathUtils.damp(dummyObj.baseY, targetGroundY, 18, dt);
          stanceVelY = 0;
        } else {
          stanceVelY = Math.max(-28, stanceVelY - 20.0 * dt);
          dummyObj.baseY += stanceVelY * dt;
          if (dummyObj.baseY <= targetGroundY) {
            const impactFallSpd = -stanceVelY;
            dummyObj.baseY = targetGroundY;
            stanceVelY = 0;
            if (impactFallSpd > 3.6 && dummyObj.health > 0) {
              stance.getStumbleVelocity(_velTmp);
              triggerDummyRagdoll(
                _velTmp.x,
                -impactFallSpd * 0.4,
                _velTmp.z,
                THREE.MathUtils.clamp(impactFallSpd * 0.6, 2.0, 4.5),
                false,
                undefined,
                'L_LEG',
                true
              );
              return;
            }
          }
        }
        stance.setBaseY(dummyObj.baseY);
        humanRig.joints.root.position.y = dummyObj.baseY;
        dummyObj.x = _posTmp.x;
        dummyObj.z = _posTmp.z;

        if (trippedMidStumble && dummyObj.health > 0) {
          stance.getStumbleLeanDirection(_leanTmp);
          stance.getStumbleVelocity(_velTmp);
          const tripSpd = THREE.MathUtils.clamp(_velTmp.length() * 1.45, 2.2, 4.4);
          triggerDummyRagdoll(
            _leanTmp.x * tripSpd,
            0,
            _leanTmp.z * tripSpd,
            tripSpd,
            false,
            undefined,
            'L_LEG',
            true
          );
          return;
        }

        stance.getCombatTargetPoints(_headTmp, _chestTmp);

        const targetBadgeY = Math.max(_headTmp.y, _chestTmp.y) + 0.44;
        hpSprite.position.x = THREE.MathUtils.damp(hpSprite.position.x, _posTmp.x, 14, dt);
        hpSprite.position.z = THREE.MathUtils.damp(hpSprite.position.z, _posTmp.z, 14, dt);
        hpSprite.position.y = THREE.MathUtils.damp(hpSprite.position.y, targetBadgeY, 14, dt);
      },
      resetArticulation: () => {
        isDeadRagdoll = false;
        isTrippedRagdoll = false;
        koFloorTimer = 0;
        stanceVelY = 0;
        deathRagdoll.allowAutoGetUp = false;
        deathRagdoll.reset();
        deathRagdoll.restoreProceduralRigFrame();
        lastDummyMode = deathRagdoll.mode;
        stance.reset();
        stance.setHomePosition(dummyX, baseY, dummyZ, initYaw);
        dummyObj.x = dummyX;
        dummyObj.z = dummyZ;
        dummyObj.baseY = baseY;
        dummyObj.height = 1.82;
        dummyObj.health = maxHealth;
        hpSprite.position.set(dummyX, baseY + 2.12, dummyZ);
        dummyObj.lastDamageDealt = 0;
        dummyObj.totalDamageDealt = 0;
        dummyObj.damageFlashTimer = 0;
        dummyObj.updateHealthBar();
      },
      dispose: () => {
        ragdollEngine?.unregisterHumanoidRagdoll(deathRagdoll);
        humanRig.dispose();
        hpTex.dispose();
        hpSpriteMat.dispose();
      },
    };

    dummyObj.updateHealthBar();
    dummies.push(dummyObj);
  }

  // 14. Active-Balance Standing Ragdoll (Always live 11-segment physics, stumbles & gets back up)
  {
    const ragX = 8.6;
    const ragZ = -0.2;
    const baseY = 0.022;
    const initYaw = -Math.PI / 2; // Faces -X toward spawn
    const dummyRadius = 0.31;

    const ragRoot = new THREE.Group();
    ragRoot.position.set(0, 0, 0);
    group.add(ragRoot);

    const ragRig = createHumanDummyRig(textures);
    ragRoot.add(ragRig.joints.root);

    const statusCanvas = document.createElement('canvas');
    statusCanvas.width = 288;
    statusCanvas.height = 84;
    const statusCtx = statusCanvas.getContext('2d');
    const statusTex = new THREE.CanvasTexture(statusCanvas);
    statusTex.colorSpace = THREE.SRGBColorSpace;
    const statusSpriteMat = new THREE.SpriteMaterial({
      map: statusTex,
      transparent: true,
      depthTest: true,
      depthWrite: false,
    });
    const statusSprite = new THREE.Sprite(statusSpriteMat);
    statusSprite.position.set(ragX, baseY + 2.12, ragZ);
    statusSprite.scale.set(1.36, 0.39, 1);
    ragRoot.add(statusSprite);

    const activeStandOpts = {
      startMode: 'ACTIVE_STAND' as const,
      autoGetUp: true,
      returnToActiveStandAfterGetUp: true,
      baseGroundSampler: (x: number, z: number) => (getBaseSurfaceAt(x, z) === 'asphalt' ? 0.022 : 0.0),
      doors,
      sweepers,
    };
    const standingRagdoll = ragdollEngine
      ? ragdollEngine.createHumanoidRagdoll(
          ragRig.joints,
          ragX,
          ragZ,
          initYaw,
          sampleWorldGround,
          colliders,
          activeStandOpts
        )
      : new ActiveHumanoidRagdoll(
          ragRig.joints,
          ragX,
          ragZ,
          initYaw,
          sampleWorldGround,
          colliders,
          activeStandOpts
        );

    const _headTmp = new THREE.Vector3();
    const _chestTmp = new THREE.Vector3();
    const _pelTmp = new THREE.Vector3();
    let knockdowns = 0;
    let lastMode = standingRagdoll.mode;
    let ragMeterHudTimer = 0;

    const ragDummyObj: FightingDummy = {
      id: 'ragdoll_dummy_1',
      kind: 'human',
      root: ragRoot,
      bodyPivot: ragRig.joints.rollPivot,
      x: ragX,
      z: ragZ,
      baseY,
      radius: dummyRadius,
      height: 1.82,
      health: 100,
      maxHealth: 100,
      infiniteHealth: true,
      lastDamageDealt: 0,
      totalDamageDealt: 0,
      damageFlashTimer: 0,
      tiltX: 0,
      tiltZ: 0,
      tiltVelX: 0,
      tiltVelZ: 0,
      getActiveRagdoll: () => standingRagdoll,
      getCombatTargetPoints: (outHead, outChest) => {
        standingRagdoll.getCombatTargetPoints(outHead, outChest);
      },
      getCombatBodyPartPoints: (out) => {
        standingRagdoll.getCombatBodyPartPoints(out);
      },
      updateHealthBar: () => {
        if (!statusCtx) return;
        const mode = standingRagdoll.mode;
        const flash = THREE.MathUtils.clamp((ragDummyObj.damageFlashTimer ?? 0) / 1.4, 0, 1);
        const lastDmg = Math.max(0, Math.round(ragDummyObj.lastDamageDealt ?? 0));
        const partTag = formatHitPartTag(ragDummyObj.lastHitBodyPart);
        const vuln = mode === 'GET_UP' ? standingRagdoll.getGetUpVulnerability() : mode === 'LIMP' ? 1 : 0;
        const vulnPct = Math.round(vuln * 100);

        const stateLabel =
          mode === 'GET_UP' ? `UP · ${vulnPct}%` : mode === 'LIMP' ? 'FALLEN' : 'BALANCING';
        const stateColor =
          mode === 'GET_UP' ? '#86efac' : mode === 'LIMP' ? '#fbbf24' : '#7ce07d';

        statusCtx.clearRect(0, 0, statusCanvas.width, statusCanvas.height);
        statusCtx.fillStyle = 'rgba(18, 21, 26, 0.94)';
        statusCtx.fillRect(8, 6, 272, 72);
        statusCtx.strokeStyle =
          mode === 'LIMP'
            ? 'rgba(251, 191, 36, 0.8)'
            : mode === 'GET_UP'
            ? 'rgba(134, 239, 172, 0.85)'
            : 'rgba(124, 224, 125, 0.5)';
        statusCtx.lineWidth = 2;
        statusCtx.strokeRect(8, 6, 272, 72);

        statusCtx.font = '600 14px "Plus Jakarta Sans", sans-serif';
        statusCtx.fillStyle = '#f5f5f4';
        statusCtx.textAlign = 'left';
        statusCtx.fillText('STANDING RAGDOLL', 18, 26);

        statusCtx.font = '600 13px "JetBrains Mono", monospace';
        statusCtx.textAlign = 'right';
        statusCtx.fillStyle = stateColor;
        statusCtx.fillText(stateLabel, 270, 26);

        statusCtx.fillStyle = 'rgba(0, 0, 0, 0.84)';
        statusCtx.fillRect(18, 34, 252, 8);
        if (mode === 'GET_UP') {
          if (vuln > 0.005) {
            statusCtx.fillStyle = vuln > 0.6 ? '#ef4444' : vuln > 0.25 ? '#f59e0b' : '#4ea84f';
            statusCtx.fillRect(18, 34, Math.max(2, Math.round(252 * vuln)), 8);
          }
        } else {
          statusCtx.fillStyle = mode === 'LIMP' ? '#f59e0b' : '#3b82f6';
          statusCtx.fillRect(18, 34, 252, 8);
        }

        statusCtx.font = '600 14px "JetBrains Mono", monospace';
        statusCtx.textAlign = 'left';
        statusCtx.fillStyle = flash > 0.05 ? '#fca5a5' : '#e7e5e4';
        const hitLabel =
          mode === 'GET_UP'
            ? `RAGDOLL METER`
            : lastDmg > 0
            ? partTag
              ? `HIT ${lastDmg} ${partTag}`
              : `HIT ${lastDmg}`
            : 'SHOVE / PUNCH';
        statusCtx.fillText(hitLabel, 18, 64);

        statusCtx.textAlign = 'right';
        statusCtx.fillStyle = '#d6d3d1';
        statusCtx.fillText(`FALLS ${knockdowns}`, 270, 64);

        statusTex.needsUpdate = true;
      },
      applyHitImpulse: (impWorldX, impWorldZ, strength, isHigh, impWorldY = 0, strikeType, hitBodyPart) => {
        const prevMode = standingRagdoll.mode;
        standingRagdoll.applyStandingImpulse(
          impWorldX,
          impWorldY,
          impWorldZ,
          strength,
          isHigh,
          strikeType,
          hitBodyPart
        );
        if ((prevMode === 'ACTIVE_STAND' || prevMode === 'GET_UP') && standingRagdoll.mode === 'LIMP') {
          knockdowns += 1;
        }
        lastMode = standingRagdoll.mode;
        ragDummyObj.updateHealthBar();
      },
      stepArticulation: (dt) => {
        if ((ragDummyObj.damageFlashTimer ?? 0) > 0) {
          ragDummyObj.damageFlashTimer = Math.max(0, (ragDummyObj.damageFlashTimer ?? 0) - dt);
          if (ragDummyObj.damageFlashTimer === 0) {
            ragDummyObj.updateHealthBar();
          }
        }

        const prevMode = standingRagdoll.mode;
        standingRagdoll.step(dt);
        if (standingRagdoll.mode !== prevMode) {
          if ((prevMode === 'ACTIVE_STAND' || prevMode === 'GET_UP') && standingRagdoll.mode === 'LIMP') {
            knockdowns += 1;
          }
          lastMode = standingRagdoll.mode;
          ragMeterHudTimer = 0;
          ragDummyObj.updateHealthBar();
        } else if (standingRagdoll.mode !== lastMode) {
          lastMode = standingRagdoll.mode;
          ragMeterHudTimer = 0;
          ragDummyObj.updateHealthBar();
        } else if (standingRagdoll.mode === 'GET_UP') {
          ragMeterHudTimer += dt;
          if (ragMeterHudTimer >= 0.04) {
            ragMeterHudTimer = 0;
            ragDummyObj.updateHealthBar();
          }
        }

        standingRagdoll.getPelvisPosition(_pelTmp);
        standingRagdoll.getCombatTargetPoints(_headTmp, _chestTmp);
        ragDummyObj.x = _pelTmp.x;
        ragDummyObj.z = _pelTmp.z;
        ragDummyObj.baseY = Math.max(0, standingRagdoll.getGroundBaseY());
        ragDummyObj.height = standingRagdoll.mode === 'LIMP' ? 0.55 : 1.82;

        const targetBadgeY = Math.max(_headTmp.y, _chestTmp.y, _pelTmp.y) + 0.56;
        statusSprite.position.x = THREE.MathUtils.damp(statusSprite.position.x, _chestTmp.x, 12, dt);
        statusSprite.position.z = THREE.MathUtils.damp(statusSprite.position.z, _chestTmp.z, 12, dt);
        statusSprite.position.y = THREE.MathUtils.damp(statusSprite.position.y, targetBadgeY, 12, dt);
      },
      resetArticulation: () => {
        knockdowns = 0;
        standingRagdoll.reset();
        lastMode = standingRagdoll.mode;
        ragDummyObj.x = ragX;
        ragDummyObj.z = ragZ;
        ragDummyObj.baseY = baseY;
        ragDummyObj.height = 1.82;
        ragDummyObj.health = 100;
        ragDummyObj.lastDamageDealt = 0;
        ragDummyObj.totalDamageDealt = 0;
        ragDummyObj.damageFlashTimer = 0;
        statusSprite.position.set(ragX, baseY + 2.12, ragZ);
        ragDummyObj.updateHealthBar();
      },
      dispose: () => {
        ragdollEngine?.unregisterHumanoidRagdoll(standingRagdoll);
        ragRig.dispose();
        statusTex.dispose();
        statusSpriteMat.dispose();
      },
    };

    ragDummyObj.updateHealthBar();
    dummies.push(ragDummyObj);
  }

  // 15. Motorized Ragdoll Sweeper Machine (knocks standing players & ragdolls down so they stand back up)
  {
    const swX = 13.5;
    const swZ = 0.0;
    const swBaseY = 0.022;
    const postRadius = 0.38;
    const armLength = 2.85;
    const armHeight = 0.72;
    const armRadius = 0.11;

    const sweeperGroup = new THREE.Group();
    sweeperGroup.position.set(swX, swBaseY, swZ);
    group.add(sweeperGroup);

    const padRedMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc22b2b,
        roughness: 0.45,
        metalness: 0.08,
      })
    );
    const hazardRingMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd9a82b,
        roughness: 0.85,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );

    // Hazard perimeter ring on ground showing sweep reach
    const hazardRing = new THREE.Mesh(
      trackGeo(new THREE.RingGeometry(armLength - 0.14, armLength + 0.06, 40)),
      hazardRingMat
    );
    hazardRing.rotation.x = -Math.PI / 2;
    hazardRing.position.y = 0.008;
    hazardRing.receiveShadow = true;
    sweeperGroup.add(hazardRing);

    // Heavy motor base & steel hub
    const basePlate = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.56, 0.64, 0.14, 16)),
      steelMat
    );
    basePlate.position.y = 0.07;
    basePlate.castShadow = true;
    basePlate.receiveShadow = true;
    sweeperGroup.add(basePlate);

    const turretBody = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(postRadius, postRadius + 0.06, 0.96, 16)),
      steelMat
    );
    turretBody.position.y = 0.56;
    turretBody.castShadow = true;
    turretBody.receiveShadow = true;
    sweeperGroup.add(turretBody);

    const hazardBand = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(postRadius + 0.02, postRadius + 0.02, 0.14, 16)),
      ladderRungMat
    );
    hazardBand.position.y = 0.34;
    sweeperGroup.add(hazardBand);

    colliders.push({
      minX: swX - postRadius,
      maxX: swX + postRadius,
      minY: swBaseY,
      maxY: swBaseY + 1.12,
      minZ: swZ - postRadius,
      maxZ: swZ + postRadius,
      climbable: false,
      surface: 'concrete',
    });

    // Rotating pivot holding the padded sweeper bar & counterweight
    const armPivot = new THREE.Group();
    armPivot.position.y = armHeight;
    sweeperGroup.add(armPivot);

    const rotorCap = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(postRadius + 0.05, postRadius + 0.05, 0.24, 16)),
      ladderRungMat
    );
    rotorCap.castShadow = true;
    armPivot.add(rotorCap);

    // Steel core rod + padded red bumper bar along +X
    const coreLength = armLength - 0.15;
    const armCore = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.045, 0.045, coreLength, 10)),
      steelMat
    );
    armCore.rotation.z = -Math.PI / 2;
    armCore.position.x = coreLength * 0.5;
    armCore.castShadow = true;
    armPivot.add(armCore);

    const padLen = armLength - postRadius - 0.22;
    const armPad = new THREE.Mesh(
      trackGeo(new THREE.CapsuleGeometry(armRadius, padLen, 6, 12)),
      padRedMat
    );
    armPad.rotation.z = -Math.PI / 2;
    armPad.position.x = postRadius + 0.16 + padLen * 0.5;
    armPad.castShadow = true;
    armPad.receiveShadow = true;
    armPivot.add(armPad);

    // Counterweight block on opposite -X side
    const counterWeight = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.46, 0.24, 0.28)),
      steelMat
    );
    counterWeight.position.x = -(postRadius + 0.25);
    counterWeight.castShadow = true;
    armPivot.add(counterWeight);

    sweepers.push({
      id: 'sweeper_machine_1',
      x: swX,
      baseY: swBaseY,
      z: swZ,
      postRadius,
      armLength,
      armHeight,
      armRadius,
      angle: 0,
      angularSpeed: 1.95,
      pivot: armPivot,
      cooldown: 0,
    });
  }

  return {
    group,
    colliders,
    ladders,
    doors,
    dummies,
    sweepers,
    getBaseSurfaceAt,
    dispose: () => {
      dummies.forEach((d) => d.dispose());
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
