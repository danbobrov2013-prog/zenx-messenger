import { useEffect, useRef } from 'react';
import * as THREE from 'three';

export default function Gift3D({ item, reducedMotion }: { item: { code: string; title: string }; reducedMotion: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
    camera.position.set(2.8, 2.1, 3.8);
    camera.lookAt(0, 0.05, 0);
    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(112, 92, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    scene.add(new THREE.AmbientLight(0xffffff, 1.5));
    const key = new THREE.DirectionalLight(0xffffff, 3.2);
    key.position.set(3, 5, 4); scene.add(key);
    const rim = new THREE.PointLight(0x8c78ff, 5, 8);
    rim.position.set(-3, 1, -2); scene.add(rim);
    const palette: Record<string, [number, number, number]> = {
      spark: [0x9b72ff,0x633ad0,0xe0d2ff], heart: [0xf06ca4,0xa92c68,0xffd0e4],
      flower: [0xf1b45b,0xa96a2f,0xffe2a2], star: [0xf4ca4e,0xa77a1c,0xfff0ad],
      rocket: [0x55bde8,0x2865b0,0xb6edff], crown: [0xe5b94a,0x9c6d19,0xffe9a1]
    };
    const [main, dark, ribbon] = palette[item.code] || palette.spark;
    const group = new THREE.Group(); scene.add(group);
    const sparkleGeometry = new THREE.BufferGeometry();
    const sparklePositions = new Float32Array(54);
    for (let i = 0; i < 18; i++) {
      const angle = (i / 18) * Math.PI * 2;
      const radius = 1.02 + (i % 3) * .13;
      sparklePositions[i * 3] = Math.cos(angle) * radius;
      sparklePositions[i * 3 + 1] = Math.sin(angle * 1.7) * .8;
      sparklePositions[i * 3 + 2] = Math.sin(angle) * radius * .55;
    }
    sparkleGeometry.setAttribute('position', new THREE.BufferAttribute(sparklePositions, 3));
    const sparkleMaterial = new THREE.PointsMaterial({color:0xd9caff,size:.045,transparent:true,opacity:.82,sizeAttenuation:true,depthWrite:false});
    const sparkles = new THREE.Points(sparkleGeometry,sparkleMaterial);
    scene.add(sparkles);
    const bodyMat = new THREE.MeshPhysicalMaterial({color:main,metalness:.28,roughness:.2,clearcoat:1,clearcoatRoughness:.1});
    const sideMat = new THREE.MeshPhysicalMaterial({color:dark,metalness:.48,roughness:.22,clearcoat:1});
    const ribbonMat = new THREE.MeshPhysicalMaterial({color:ribbon,metalness:.72,roughness:.16,clearcoat:1});
    const addMesh = (geometry: THREE.BufferGeometry, material: THREE.Material = bodyMat, y = 0) => { const mesh = new THREE.Mesh(geometry, material); mesh.position.y = y; group.add(mesh); return mesh; };
    if (item.code === 'heart') {
      const shape = new THREE.Shape(); shape.moveTo(0,-.48); shape.bezierCurveTo(-.18,-.28,-.72,.08,-.58,.48); shape.bezierCurveTo(-.43,.83,-.08,.76,0,.48); shape.bezierCurveTo(.22,.82,.56,.72,.62,.42); shape.bezierCurveTo(.7,.08,.2,-.28,0,-.48);
      const heart = addMesh(new THREE.ExtrudeGeometry(shape,{depth:.22,bevelEnabled:true,bevelSegments:4,steps:1,bevelSize:.07,bevelThickness:.07}),bodyMat,-.02); heart.rotation.z=Math.PI; heart.scale.set(1.05,1.05,1);
      const gem=addMesh(new THREE.SphereGeometry(.09,20,16),ribbonMat,.12); gem.position.set(.02,.04,.27);
    } else if (item.code === 'flower') {
      for(let i=0;i<7;i++){const angle=i*Math.PI*2/7;const petal=addMesh(new THREE.SphereGeometry(.29,24,18),bodyMat,.12);petal.scale.set(.58,1.35,.48);petal.position.set(Math.cos(angle)*.34,.12+Math.sin(angle)*.34,0);petal.rotation.z=-angle;}
      const center=addMesh(new THREE.SphereGeometry(.25,28,20),ribbonMat,.12);center.position.z=.16;
      const stem=addMesh(new THREE.CylinderGeometry(.035,.05,.9,12),sideMat,-.72);stem.position.z=-.04;
      for(let i=0;i<2;i++){const leaf=addMesh(new THREE.SphereGeometry(.18,18,12),ribbonMat,-.65+i*.2);leaf.scale.set(1.8,.55,.45);leaf.rotation.z=i?-.55:.55;leaf.position.x=i?.16:-.16;}
    } else if (item.code === 'star') {
      const shape=new THREE.Shape();for(let i=0;i<10;i++){const a=Math.PI/2+i*Math.PI/5,r=i%2===0?.72:.34,x=Math.cos(a)*r,y=Math.sin(a)*r;i===0?shape.moveTo(x,y):shape.lineTo(x,y);}shape.closePath();
      const star=addMesh(new THREE.ExtrudeGeometry(shape,{depth:.2,bevelEnabled:true,bevelSegments:3,bevelSize:.055,bevelThickness:.05}),bodyMat,-.1);star.rotation.x=-.12;
      const gem=addMesh(new THREE.OctahedronGeometry(.16,1),ribbonMat,.08);gem.position.z=.2;
    } else if (item.code === 'rocket') {
      const body=addMesh(new THREE.CylinderGeometry(.28,.36,1.12,32),bodyMat,-.05);body.rotation.z=-Math.PI/2;
      const nose=addMesh(new THREE.ConeGeometry(.28,.5,32),ribbonMat);nose.rotation.z=-Math.PI/2;nose.position.x=.82;
      const window=addMesh(new THREE.SphereGeometry(.13,24,18),sideMat);window.scale.set(.4,1,1);window.position.set(.18,0,.25);
      for(const side of [-1,1]){const fin=addMesh(new THREE.ConeGeometry(.22,.48,4),ribbonMat,-.38);fin.rotation.z=Math.PI/2;fin.position.set(-.48,side*.28,0);fin.rotation.x=side*.2;}
      const flame=addMesh(new THREE.ConeGeometry(.18,.55,24),new THREE.MeshBasicMaterial({color:0xffa34d}));flame.rotation.z=Math.PI/2;flame.position.x=-.78;
    } else if (item.code === 'crown') {
      const base=addMesh(new THREE.CylinderGeometry(.58,.62,.22,48),bodyMat,-.3);base.scale.z=.72;
      for(let i=0;i<5;i++){const a=-Math.PI/2+i*Math.PI/4;const spike=addMesh(new THREE.ConeGeometry(.16,.62,4),ribbonMat,.03);spike.position.set(Math.cos(a)*.48,.05,Math.sin(a)*.34);spike.rotation.z=Math.cos(a)*-.28;}
      for(let i=0;i<3;i++){const gem=addMesh(new THREE.OctahedronGeometry(.095,1),sideMat,-.24);gem.position.set((i-1)*.29,-.24,.43);}
    } else {
      const crystal=addMesh(new THREE.OctahedronGeometry(.72,1),bodyMat,0);crystal.rotation.set(.2,.3,.2);crystal.scale.set(.82,1.15,.82);
      const orbit=addMesh(new THREE.TorusGeometry(.83,.025,8,64),ribbonMat,0);orbit.rotation.x=Math.PI/2.5;
      const spark=addMesh(new THREE.OctahedronGeometry(.13,0),ribbonMat,.78);spark.position.set(.58,.5,.18);
    }
    const resize = () => {
      const width = Math.max(1, canvas.clientWidth || 112);
      const height = Math.max(1, canvas.clientHeight || 92);
      renderer.setSize(width,height,false); camera.aspect=width/height; camera.updateProjectionMatrix();
    };
    resize();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    observer?.observe(canvas);
    let frame = 0;
    const animate = () => {
      if (!reducedMotion) {
        const t = performance.now() * .001;
        group.rotation.y = Math.sin(t * .55) * .28;
        group.rotation.x = Math.sin(t * .38) * .055;
        group.position.y = Math.sin(t * 1.7) * .055;
        const pulse = 1 + Math.sin(t * 2.1) * .018;
        group.scale.setScalar(pulse);
        sparkles.rotation.y = -t * .16;
        sparkles.rotation.x = Math.sin(t * .45) * .12;
        sparkleMaterial.opacity = .58 + (Math.sin(t * 2.4) + 1) * .16;
      }
      renderer.render(scene,camera);
      if (!reducedMotion) frame = requestAnimationFrame(animate);
    };
    animate();
    return () => {
      cancelAnimationFrame(frame); observer?.disconnect();
      group.traverse(object => {
        if (object instanceof THREE.Mesh) { object.geometry.dispose(); const materials=Array.isArray(object.material)?object.material:[object.material]; materials.forEach(material=>material.dispose()); }
      });
      sparkleGeometry.dispose(); sparkleMaterial.dispose(); scene.remove(sparkles);
      renderer.dispose();
    };
  }, [item.code, reducedMotion]);
  return <canvas ref={canvasRef} className="gift-3d-canvas" aria-label={item.title} />;
}
