import {AppRegistry} from 'react-native';
import {enableScreens} from 'react-native-screens';
import 'react-native-gesture-handler';

enableScreens();
import App from './App';

AppRegistry.registerComponent('ExploreUncharted', () => App);
