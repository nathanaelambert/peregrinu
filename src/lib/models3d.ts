import * as THREE from "three";

/**
 * Local coordinate convention for surface miniatures:
 *   +Y = Forward heading (local North when bearing = 0)
 *   +X = Right (local East when bearing = 0)
 *   +Z = Upward away from Earth's surface (surface normal)
 *
 * Models are built at delicate miniature scale (~5.5x smaller than v1)
 * so they sit naturally inside countries, straits, and cities!
 */

const MINI_UNIT = 0.34; // Slightly bigger miniature scale so details pop while remaining delicate!

export interface StagecoachRig {
  group: THREE.Group;
  wheels: THREE.Object3D[];
}

export interface BoatRig {
  group: THREE.Group;
  pennant: THREE.Mesh;
}

export interface HouseRig {
  group: THREE.Group;
  smokePuffs: THREE.Mesh[];
}

export interface CityModelRig {
  group: THREE.Group;
  plinthRing: THREE.Mesh;
  smokeGroup: THREE.Group;
  smokePuffs: THREE.Mesh[];
  portPier: THREE.Group;
}

export function createStagecoachModel(): StagecoachRig {
  const root = new THREE.Group();
  const group = new THREE.Group();
  const wheels: THREE.Object3D[] = [];

  const mahoganyMat = new THREE.MeshStandardMaterial({
    color: 0x5c2614,
    roughness: 0.45,
    metalness: 0.12,
  });
  const creamPanelMat = new THREE.MeshStandardMaterial({
    color: 0xe8d5a7,
    roughness: 0.55,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xd4a44a,
    roughness: 0.3,
    metalness: 0.7,
  });
  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x26211d,
    roughness: 0.65,
    metalness: 0.45,
  });
  const woodWheelMat = new THREE.MeshStandardMaterial({
    color: 0x824c27,
    roughness: 0.6,
  });
  const windowMat = new THREE.MeshStandardMaterial({
    color: 0x1e2c3a,
    roughness: 0.25,
  });
  const horseMat = new THREE.MeshStandardMaterial({
    color: 0x4a2e1b,
    roughness: 0.7,
  });

  const buildWheel = (radius: number) => {
    const wGrp = new THREE.Group();
    const rimGeo = new THREE.TorusGeometry(radius, radius * 0.14, 7, 16);
    rimGeo.rotateY(Math.PI / 2);
    wGrp.add(new THREE.Mesh(rimGeo, woodWheelMat));

    const hubGeo = new THREE.CylinderGeometry(
      radius * 0.25,
      radius * 0.25,
      radius * 0.38,
      8
    );
    hubGeo.rotateZ(Math.PI / 2);
    wGrp.add(new THREE.Mesh(hubGeo, brassMat));

    for (let s = 0; s < 3; s++) {
      const spk = new THREE.Mesh(
        new THREE.CylinderGeometry(radius * 0.06, radius * 0.06, radius * 1.9, 5),
        woodWheelMat
      );
      spk.rotation.x = (s * Math.PI) / 3;
      wGrp.add(spk);
    }
    return wGrp;
  };

  const wheelSpecs: [number, number, number][] = [
    [-0.0085, -0.0085, 0.0062],
    [0.0085, -0.0085, 0.0062],
    [-0.0082, 0.0085, 0.005],
    [0.0082, 0.0085, 0.005],
  ];
  for (const [wx, wy, wr] of wheelSpecs) {
    const w = buildWheel(wr);
    w.position.set(wx, wy, wr);
    group.add(w);
    wheels.push(w);
  }

  const perch = new THREE.Mesh(
    new THREE.BoxGeometry(0.005, 0.022, 0.0022),
    ironMat
  );
  perch.position.set(0, 0, 0.0062);
  group.add(perch);

  const lowerCabin = new THREE.Mesh(
    new THREE.BoxGeometry(0.0128, 0.017, 0.0085),
    mahoganyMat
  );
  lowerCabin.position.set(0, -0.0008, 0.0118);
  group.add(lowerCabin);

  const upperCabin = new THREE.Mesh(
    new THREE.BoxGeometry(0.0134, 0.016, 0.0082),
    creamPanelMat
  );
  upperCabin.position.set(0, -0.0008, 0.0195);
  group.add(upperCabin);

  const roofRail = new THREE.Mesh(
    new THREE.BoxGeometry(0.012, 0.014, 0.0022),
    brassMat
  );
  roofRail.position.set(0, -0.0008, 0.0242);
  group.add(roofRail);

  const winPane = new THREE.Mesh(
    new THREE.BoxGeometry(0.014, 0.0055, 0.005),
    windowMat
  );
  winPane.position.set(0, -0.0008, 0.0198);
  group.add(winPane);

  const driverBox = new THREE.Mesh(
    new THREE.BoxGeometry(0.011, 0.0055, 0.0065),
    mahoganyMat
  );
  driverBox.position.set(0, 0.0095, 0.0145);
  group.add(driverBox);

  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0006, 0.0006, 0.02, 6),
    woodWheelMat
  );
  pole.position.set(0, 0.018, 0.007);
  group.add(pole);

  for (const hx of [-0.0042, 0.0042]) {
    const h = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.0038, 0.0105, 0.0044),
      horseMat
    );
    body.position.set(0, 0, 0.0075);
    h.add(body);
    const neck = new THREE.Mesh(
      new THREE.BoxGeometry(0.0026, 0.0035, 0.0065),
      horseMat
    );
    neck.position.set(0, 0.0045, 0.0112);
    neck.rotation.x = -0.35;
    h.add(neck);
    h.position.set(hx, 0.022, 0);
    group.add(h);
  }

  group.scale.setScalar(MINI_UNIT);
  root.add(group);
  return { group: root, wheels };
}

export function createSailingBoatModel(): BoatRig {
  const root = new THREE.Group();
  const group = new THREE.Group();

  const hullMat = new THREE.MeshStandardMaterial({
    color: 0x4e2a14,
    roughness: 0.55,
  });
  const deckMat = new THREE.MeshStandardMaterial({
    color: 0xb98b52,
    roughness: 0.65,
  });
  const mastMat = new THREE.MeshStandardMaterial({
    color: 0x734623,
    roughness: 0.6,
  });
  const sailMat = new THREE.MeshStandardMaterial({
    color: 0xf7efe0,
    roughness: 0.72,
    side: THREE.DoubleSide,
  });
  const flagMat = new THREE.MeshBasicMaterial({
    color: 0x9e2a2b,
    side: THREE.DoubleSide,
  });

  const hullShape = new THREE.Shape();
  hullShape.moveTo(0, 0.022);
  hullShape.quadraticCurveTo(0.0085, 0.01, 0.0082, -0.005);
  hullShape.lineTo(0.0065, -0.018);
  hullShape.lineTo(-0.0065, -0.018);
  hullShape.lineTo(-0.0082, -0.005);
  hullShape.quadraticCurveTo(-0.0085, 0.01, 0, 0.022);

  const hullGeo = new THREE.ExtrudeGeometry(hullShape, {
    depth: 0.0072,
    bevelEnabled: true,
    bevelThickness: 0.0015,
    bevelSize: 0.0012,
    bevelSegments: 2,
  });
  const hullMesh = new THREE.Mesh(hullGeo, hullMat);
  hullMesh.position.set(0, 0, 0.0012);
  group.add(hullMesh);

  const deckMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.012, 0.028, 0.0015),
    deckMat
  );
  deckMesh.position.set(0, -0.001, 0.0092);
  group.add(deckMesh);

  const sternCabin = new THREE.Mesh(
    new THREE.BoxGeometry(0.0115, 0.0095, 0.0052),
    hullMat
  );
  sternCabin.position.set(0, -0.0128, 0.0118);
  group.add(sternCabin);

  const addMast = (
    yPos: number,
    height: number,
    sails: [number, number, number][]
  ) => {
    const mastGeo = new THREE.CylinderGeometry(0.0007, 0.0011, height, 7);
    mastGeo.rotateX(Math.PI / 2);
    const mast = new THREE.Mesh(mastGeo, mastMat);
    mast.position.set(0, yPos, 0.0085 + height * 0.5);
    group.add(mast);

    for (const [zc, w, sh] of sails) {
      const rCurve = w * 0.82;
      const thetaLen = 2 * Math.asin(Math.min(0.95, w / (2 * rCurve)));
      const sailGeo = new THREE.CylinderGeometry(
        rCurve,
        rCurve * 1.04,
        sh,
        12,
        1,
        true,
        -thetaLen * 0.5,
        thetaLen
      );
      sailGeo.rotateX(Math.PI / 2);
      sailGeo.rotateZ(Math.PI);
      const sail = new THREE.Mesh(sailGeo, sailMat);
      sail.position.set(0, yPos - rCurve * 0.82 + 0.003, zc);
      group.add(sail);
    }
  };

  addMast(0.009, 0.03, [
    [0.019, 0.016, 0.0105],
    [0.031, 0.012, 0.008],
  ]);
  addMast(-0.004, 0.036, [
    [0.021, 0.019, 0.012],
    [0.034, 0.014, 0.009],
  ]);

  const pennantGeo = new THREE.PlaneGeometry(0.0085, 0.003);
  pennantGeo.rotateX(Math.PI / 2);
  pennantGeo.rotateZ(Math.PI / 2);
  pennantGeo.translate(0, 0.0042, 0);
  const pennant = new THREE.Mesh(pennantGeo, flagMat);
  pennant.position.set(0, -0.004, 0.045);
  group.add(pennant);

  group.scale.setScalar(MINI_UNIT);
  root.add(group);
  return { group: root, pennant };
}

export function createHomesteadHouseModel(): HouseRig {
  const root = new THREE.Group();
  const group = new THREE.Group();
  const smokePuffs: THREE.Mesh[] = [];

  const stoneMat = new THREE.MeshStandardMaterial({
    color: 0x7c7468,
    roughness: 0.85,
  });
  const plasterMat = new THREE.MeshStandardMaterial({
    color: 0xf2e6cb,
    roughness: 0.7,
  });
  const timberMat = new THREE.MeshStandardMaterial({
    color: 0x472d1b,
    roughness: 0.65,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0x8f3926,
    roughness: 0.62,
  });
  const brickMat = new THREE.MeshStandardMaterial({
    color: 0x783222,
    roughness: 0.75,
  });
  const warmWindowMat = new THREE.MeshBasicMaterial({
    color: 0xffd275,
  });
  const smokeMat = new THREE.MeshStandardMaterial({
    color: 0xdad2c4,
    roughness: 0.95,
    transparent: true,
    opacity: 0.8,
  });

  const base = new THREE.Mesh(
    new THREE.BoxGeometry(0.022, 0.018, 0.0035),
    stoneMat
  );
  base.position.set(0, 0, 0.0018);
  group.add(base);

  const walls = new THREE.Mesh(
    new THREE.BoxGeometry(0.018, 0.0145, 0.012),
    plasterMat
  );
  walls.position.set(0, 0, 0.0095);
  group.add(walls);

  const gableShape = new THREE.Shape();
  gableShape.moveTo(-0.0095, 0);
  gableShape.lineTo(0.0095, 0);
  gableShape.lineTo(0, 0.0105);
  gableShape.closePath();

  const roofGeo = new THREE.ExtrudeGeometry(gableShape, {
    depth: 0.021,
    bevelEnabled: false,
  });
  roofGeo.rotateY(Math.PI / 2);
  roofGeo.rotateX(Math.PI / 2);
  roofGeo.translate(-0.0105, 0, 0.0155);
  group.add(new THREE.Mesh(roofGeo, roofMat));

  const chimney = new THREE.Mesh(
    new THREE.BoxGeometry(0.0038, 0.0038, 0.013),
    brickMat
  );
  chimney.position.set(0.005, -0.003, 0.023);
  group.add(chimney);

  for (let p = 0; p < 3; p++) {
    const puff = new THREE.Mesh(
      new THREE.SphereGeometry(0.0022 + p * 0.0006, 8, 8),
      smokeMat
    );
    puff.position.set(0.005, -0.003, 0.031 + p * 0.005);
    group.add(puff);
    smokePuffs.push(puff);
  }

  const door = new THREE.Mesh(
    new THREE.BoxGeometry(0.004, 0.0012, 0.0072),
    timberMat
  );
  door.position.set(0, -0.0074, 0.007);
  group.add(door);

  for (const wx of [-0.0055, 0.0055]) {
    const win = new THREE.Mesh(
      new THREE.BoxGeometry(0.0032, 0.0012, 0.0034),
      warmWindowMat
    );
    win.position.set(wx, -0.0074, 0.011);
    group.add(win);
  }

  group.scale.setScalar(MINI_UNIT);
  root.add(group);
  return { group: root, smokePuffs };
}

/**
 * Small 3D Miniature Model of a Selected City (town hall/church spire + clustered houses + optional chimney smoke)
 */
export function createSelectedCityModel(): CityModelRig {
  const root = new THREE.Group();
  const group = new THREE.Group();
  const smokeGroup = new THREE.Group();
  const smokePuffs: THREE.Mesh[] = [];
  const portPier = new THREE.Group();

  const stoneBaseMat = new THREE.MeshStandardMaterial({
    color: 0xcbbfa6,
    roughness: 0.85,
  });
  const wallMat = new THREE.MeshStandardMaterial({
    color: 0xefe3c8,
    roughness: 0.72,
  });
  const roofSlateMat = new THREE.MeshStandardMaterial({
    color: 0x544b45,
    roughness: 0.65,
  });
  const roofTerraMat = new THREE.MeshStandardMaterial({
    color: 0x8f402c,
    roughness: 0.65,
  });
  const timberMat = new THREE.MeshStandardMaterial({
    color: 0x5c3e26,
    roughness: 0.7,
  });
  const smokeMat = new THREE.MeshStandardMaterial({
    color: 0xd8d0c2,
    roughness: 0.95,
    transparent: true,
    opacity: 0.85,
  });

  // Circular town cobble plinth + selection highlight ring
  const plinthGeo = new THREE.CylinderGeometry(0.017, 0.019, 0.003, 18);
  plinthGeo.rotateX(Math.PI / 2);
  plinthGeo.translate(0, 0, 0.0015);
  group.add(new THREE.Mesh(plinthGeo, stoneBaseMat));

  const ringGeo = new THREE.RingGeometry(0.0195, 0.0245, 24);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x8b261d,
    side: THREE.DoubleSide,
  });
  const plinthRing = new THREE.Mesh(ringGeo, ringMat);
  plinthRing.position.set(0, 0, 0.0022);
  plinthRing.visible = false;
  group.add(plinthRing);

  // Helper to place a small town building
  const addBuilding = (
    bx: number,
    by: number,
    w: number,
    d: number,
    h: number,
    slate = false
  ) => {
    const bMesh = new THREE.Mesh(new THREE.BoxGeometry(w, d, h), wallMat);
    bMesh.position.set(bx, by, 0.003 + h * 0.5);
    group.add(bMesh);

    const roofCone = new THREE.ConeGeometry(
      Math.max(w, d) * 0.74,
      h * 0.65,
      4
    );
    roofCone.rotateX(Math.PI / 2);
    roofCone.rotateZ(Math.PI / 4);
    const rMesh = new THREE.Mesh(
      roofCone,
      slate ? roofSlateMat : roofTerraMat
    );
    rMesh.position.set(bx, by, 0.003 + h + h * 0.32);
    group.add(rMesh);
  };

  // Central Town Hall / Belltower Spire
  addBuilding(0, 0.002, 0.0085, 0.0085, 0.012, true);
  const tower = new THREE.Mesh(
    new THREE.BoxGeometry(0.0046, 0.0046, 0.022),
    wallMat
  );
  tower.position.set(0, 0.002, 0.014);
  group.add(tower);

  const spireGeo = new THREE.ConeGeometry(0.0036, 0.013, 6);
  spireGeo.rotateX(Math.PI / 2);
  const spire = new THREE.Mesh(spireGeo, roofSlateMat);
  spire.position.set(0, 0.002, 0.0315);
  group.add(spire);

  // Surrounding clustered town houses
  addBuilding(-0.0085, -0.004, 0.007, 0.006, 0.008, false);
  addBuilding(0.0082, -0.0045, 0.0068, 0.0062, 0.0085, false);
  addBuilding(-0.005, 0.009, 0.0062, 0.0055, 0.0072, false);
  addBuilding(0.0068, 0.0082, 0.0058, 0.0058, 0.007, true);

  // Port pier / jetty if coastal
  const pier = new THREE.Mesh(
    new THREE.BoxGeometry(0.0038, 0.012, 0.0022),
    timberMat
  );
  pier.position.set(0, -0.021, 0.0018);
  portPier.add(pier);
  group.add(portPier);

  // Rising chimney smoke puffs (visible when player is settled in this selected city!)
  for (let p = 0; p < 4; p++) {
    const puff = new THREE.Mesh(
      new THREE.SphereGeometry(0.0028 + p * 0.0008, 9, 9),
      smokeMat
    );
    puff.position.set(0.0065, -0.004, 0.018 + p * 0.0065);
    smokeGroup.add(puff);
    smokePuffs.push(puff);
  }
  smokeGroup.visible = false;
  group.add(smokeGroup);

  group.scale.setScalar(MINI_UNIT);
  root.add(group);
  return { group: root, plinthRing, smokeGroup, smokePuffs, portPier };
}

/**
 * Delicate 3D Wax Map Pin (for Destination & non-overlapping Start marker)
 */
export function createMapPinMesh(
  headHex: number,
  scale = 1.0,
  withFinial = false
): THREE.Group {
  const pin = new THREE.Group();
  const s = scale * MINI_UNIT * 1.45;

  const needleMat = new THREE.MeshStandardMaterial({
    color: 0xb89b67,
    roughness: 0.28,
    metalness: 0.82,
  });
  const headMat = new THREE.MeshStandardMaterial({
    color: headHex,
    roughness: 0.32,
    metalness: 0.18,
  });

  const shaftH = 0.026 * s;
  const shaftGeo = new THREE.ConeGeometry(0.0018 * s, shaftH, 10);
  shaftGeo.rotateX(-Math.PI / 2);
  shaftGeo.translate(0, 0, shaftH * 0.5);
  pin.add(new THREE.Mesh(shaftGeo, needleMat));

  const headR = 0.0068 * s;
  const headGeo = new THREE.SphereGeometry(headR, 14, 12);
  const head = new THREE.Mesh(headGeo, headMat);
  head.position.set(0, 0, shaftH + headR * 0.82);
  pin.add(head);

  if (withFinial) {
    const finial = new THREE.Mesh(
      new THREE.SphereGeometry(0.0024 * s, 8, 8),
      needleMat
    );
    finial.position.set(0, 0, shaftH + headR * 1.78);
    pin.add(finial);
  }

  return pin;
}
