/* Every plot owns its backing store. Clear in device pixels so a rounded-up
 * final row/column cannot retain a partial frame at 125/150/175% scaling. */
(function(SF){
  'use strict';
  function ratio(surface){
    return surface.ownerDocument?.defaultView?.devicePixelRatio||1;
  }
  function begin(context,scale=ratio(context.canvas)){
    const {width,height}=context.canvas;
    context.setTransform(1,0,0,1,0,0);
    context.clearRect(0,0,width,height);
    context.beginPath();
    context.setTransform(scale,0,0,scale,0,0);
  }
  SF.plotSurface={ratio,begin};
})(window.SF=window.SF||{});
