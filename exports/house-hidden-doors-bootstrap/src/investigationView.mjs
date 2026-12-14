// A single camera-independent display transform for both the scene and its SVG hit regions.
export const MAX_ZOOM = 4;
const clamp = (n,a,b)=>Math.min(b,Math.max(a,n));
export function viewGeometry(width,height,zoom,cx=.5,cy=.5) {
  if (![width,height,zoom,cx,cy].every(Number.isFinite)||width<=0||height<=0) throw new RangeError('Invalid investigation viewport');
  const scale=clamp(zoom,1,MAX_ZOOM), w=width*scale,h=w/2;
  const x=w<=width?(width-w)/2:clamp(width/2-cx*w,width-w,0);
  const y=h<=height?(height-h)/2:clamp(height/2-cy*h,height-h,0);
  return {w,h,x,y,zoom:scale,cx:clamp((width/2-x)/w,0,1),cy:clamp((height/2-y)/h,0,1)};
}
export function zoomAt(width,height,g,next,px,py) {
  const z=clamp(next,1,MAX_ZOOM),w=width*z,h=w/2;
  return viewGeometry(width,height,z,(width/2-px)/w+(px-g.x)/g.w,(height/2-py)/h+(py-g.y)/g.h);
}
export function panBy(width,height,g,dx,dy) {
  return viewGeometry(width,height,g.zoom,g.cx-dx/g.w,g.cy-dy/g.h);
}
