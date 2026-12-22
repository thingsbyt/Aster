'use strict';
const {configureProfile}=require('./desktop-platform');
function isolate(app){return configureProfile(app,'practice');}
module.exports={isolate};
